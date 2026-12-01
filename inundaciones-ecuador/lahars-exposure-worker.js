'use strict';

// Areas and clipped rings are computed off-line in UTM 17S. This worker
// evaluates the published time series without recomputing geometric overlays.
const COLORS=['#377b4a','#e3bc44','#e89138','#ca5d28','#b8323c'];
const ASSET='data/sangolqui-lahars/exposicion-edificios-v1.json.gz';
const DIGEST='b494beede2924f95ae2ff6583043c2e91f6ccc97cd911415447dd2f710a8bb04';
const RAW='https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/f7d14e74cec313e9f3655e28c4755452fd96c7d8/inundaciones-ecuador/';
const MIRROR='https://cdn.jsdelivr.net/gh/stevanjazziel-ui/geoportal-catastro@f7d14e74cec313e9f3655e28c4755452fd96c7d8/inundaciones-ecuador/';
let source, solution, fixedSolution;

function uint16(encoded){
 const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
 return new Uint16Array(bytes.buffer);
}

async function load(proof){
 if(!source){
  const local=['localhost','127.0.0.1','[::1]'].includes(self.location.hostname);
  async function read(base){
   const result=await fetch(base+ASSET+'?sha='+DIGEST.slice(0,16));
   if(!result.ok)throw Error('No se pudo abrir el índice de exposición.');
   return result.arrayBuffer();
  }
  const bytes=local?await read(''):await read(RAW).catch(()=>read(MIRROR));
  const check=await crypto.subtle.digest('SHA-256',bytes);
  const actual=Array.from(new Uint8Array(check),v=>v.toString(16).padStart(2,'0')).join('');
  if(actual!==DIGEST)throw Error('El índice de exposición no coincide con la versión publicada.');
  let data;
  if(typeof DecompressionStream!=='undefined')
   data=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  else{
   if(!self.fflate)importScripts('lahars-gzip.js?v=1');
   data=JSON.parse(new TextDecoder().decode(self.fflate.gunzipSync(new Uint8Array(bytes))));
  }
  if(data.schema!==1)throw Error('La versión del índice de exposición no es compatible.');
  const n=data.cellArea.length,k=data.times.length;
  data.hydro=data.hydro.map(entry=>Object.fromEntries(Object.entries(entry).map(([key,value])=>[key,uint16(value)])));
  if(data.hydro.some(h=>h.depth.length!==n*k||h.speed.length!==n*k||h.peak.length!==n))
   throw Error('Los estados de flujo del índice están incompletos.');
  source=data;
 }
 const trace=source.sources.find(x=>x.scenario===proof.scenario);
 if(!source.cadastre.includes(proof.cadastre)||source.buildingsRevision!==proof.revision||
    source.audit!==proof.audit||source.campus!==proof.campus||!trace||trace.depth!==proof.depth||
    trace.peak!==proof.peak||trace.geometry!==proof.geometry||source.slots!==proof.slots||
    source.rows.length!==proof.count||
    (proof.other&&!source.sources.some(x=>x.depth===proof.other.depth&&x.peak===proof.other.peak&&x.geometry===proof.other.geometry)))
  throw Error('La edición de las huellas o del modelo no coincide con el índice de exposición.');
 return {resolution:source.resolution,times:source.times,crs:source.crs,colors:COLORS,sources:source.sources,
  facilities:source.facilities};
}

function category(value,cuts){
 return value<=0?0:value<cuts[0]?1:value<cuts[1]?2:value<cuts[2]?3:4;
}

function calculate(scenario,threshold,cuts){
 if(!Number.isInteger(threshold)||threshold<5||threshold>65534||
    cuts?.length!==3||!cuts.every((v,i)=>Number.isInteger(v)&&v>(cuts[i-1]||0)&&v<100))
  throw Error('Indica un espesor de al menos 5 cm y tres cortes crecientes menores que 100.');
 const runs=scenario==='both'?source.hydro:[source.hydro[scenario==='santa'?1:0]];
 const n=source.cellArea.length,k=source.times.length, step=source.times[1]-source.times[0];
 const wet=Array.from({length:k},()=>new Uint8Array(n));
 const instantSpeed=new Uint16Array(n);
 const peaks=new Uint16Array(n);
 const envelope=new Uint8Array(n);
 for(const run of runs){
  for(let i=0;i<n;i++){
   peaks[i]=Math.max(peaks[i],run.peak[i]);
   if(run.peak[i]>=threshold)envelope[i]=1;
  }
  for(let t=0;t<k;t++){
   for(let i=0;i<n;i++){
    const j=t*n+i;
    if(run.depth[j]<threshold)continue;
    wet[t][i]=1;
    instantSpeed[i]=Math.max(instantSpeed[i],run.speed[j]);
   }
  }
 }
 const bySlot=new Map();
 for(const [slot,id,area,covered,name,hits] of source.rows){
  const row={slot,id,area,covered:Boolean(covered),name,hits};
  bySlot.set(slot,row);
  if(!covered||!hits.length)continue;
  const sample=new Float32Array(k), cumulative=new Float32Array(k), seen=new Uint8Array(hits.length);
  let accumulated=0,envelopeArea=0,maxDepth=0,speed=null,maxArea=0,first=-1,duration=0;
  for(const [i,a] of hits){
   if(!envelope[i])continue;
   envelopeArea+=a;
   maxDepth=Math.max(maxDepth,peaks[i]);
   if(wet.some(frame=>frame[i]))speed=Math.max(speed??0,instantSpeed[i]);
  }
  if(!envelopeArea)continue;
  for(let t=0;t<k;t++){
   let wetArea=0;
   for(let j=0;j<hits.length;j++){
    const [i,a]=hits[j];
    if(!wet[t][i])continue;
    wetArea+=a;
    if(!seen[j]){seen[j]=1;accumulated+=a;}
   }
   sample[t]=Math.min(area,wetArea);
   cumulative[t]=Math.min(area,accumulated);
   maxArea=Math.max(maxArea,wetArea);
   if(wetArea>0&&first<0)first=t;
   if(t>0)duration+=step*((sample[t]>0?1:0)+(sample[t-1]>0?1:0))/2;
  }
  row.series={sample,cumulative,maxArea:Math.min(area,maxArea),envelopeArea:Math.min(area,envelopeArea),
   maxDepth,speed,first,duration:first<0?null:duration};
 }
 solution={bySlot,cuts,threshold,scenario,wet,envelope,runs};
 return {scenario,threshold,cuts};
}

function value(row,frame,all){
 if(!row.covered)return null;
 return (all?row.series?.envelopeArea:row.series?.sample[frame])??0;
}
function percentage(area,total){return Math.min(100,Math.max(0,area/total*100));}
function snapshot(frame,all,theme,stats,config){
 const categories=theme?new Uint8Array(source.slots):null;
 const bins=[0,0,0,0,0],top=[];
 const allowed=config?.facilitySlots?new Set(config.facilitySlots):null;
 let count=0,uncovered=0,representative=null,bestArea=-1;
 for(const row of solution.bySlot.values()){
  const a=config?.mode==='cumulative'?(row.covered?row.series?.cumulative[frame]??0:null):value(row,frame,config?config.mode==='maximum':all);
  if(a===null){uncovered++;continue;}
  const pct=percentage(a,row.area), bin=category(pct,config?[30,60,90]:solution.cuts);
  const selected=(!allowed||allowed.has(row.slot)&&bin>0)&&(config?.filter==null||config.filter===bin);
  if(categories&&selected){
   categories[row.slot]=allowed?5:bin+1;
   if(config?.filter!=null&&a>bestArea){bestArea=a;representative=row.slot;}
  }
  if(stats){
   bins[bin]++;
   if(a>0)top.push({slot:row.slot,id:row.id,name:row.name,pct,area:a});
  }
  count++;
 }
 if(!stats)return {categories,representative};
 const wet=all?solution.envelope:solution.wet[frame];
 const m2=source.cellArea.reduce((sum,v,i)=>sum+(wet[i]?v:0),0);
 top.sort((a,b)=>b.pct-a.pct||b.area-a.area||a.slot-b.slot);
 const selected=top.slice(0,6);
 const critical=[];
 for(const {name,type,official,osm,slots} of source.facilities){
  const ranked=slots.map(slot=>solution.bySlot.get(slot)).filter(Boolean)
   .map(row=>({slot:row.slot,area:value(row,frame,all)})).filter(row=>row.area>0)
   .sort((a,b)=>b.area-a.area);
  if(ranked.length)critical.push({name,type,official,osm,slot:ranked[0].slot,exposed:ranked.length});
 }
 return {categories,count,uncovered,exposed:count-bins[0],m2,bins,top:selected,critical};
}

function measure(row,frame,all){
 const s=row.series,shown=value(row,frame,all);
 const first=s?.first??-1;
 const detected=first>=0&&(all||first<=frame);
 const arrival=detected?[source.times[Math.max(0,first-1)],source.times[first]]:null;
 const available=row.covered;
 let maxArea=null,accumulated=null,depth=null,speed=null,duration=null;
 if(available){
  maxArea=all?s?.maxArea??0:0;
  accumulated=all?s?.envelopeArea??0:s?.cumulative[frame]??0;
  if(all){
   depth=s?.maxDepth??null;
   speed=s?.speed??null;
   duration=s?.duration??null;
  }else if(s){
   for(let i=0;i<=frame;i++){
    maxArea=Math.max(maxArea,s.sample[i]);
    if(detected&&i>0){
     duration=(duration??0)+(source.times[i]-source.times[i-1])*((s.sample[i]>0?1:0)+(s.sample[i-1]>0?1:0))/2;
    }
   }
   if(shown>0){
    const start=frame*source.cellArea.length;
    for(const [cell] of row.hits)for(const run of solution.runs){
     const value=run.depth[start+cell];
     if(value<solution.threshold)continue;
     depth=Math.max(depth??0,value);
     speed=Math.max(speed??0,run.speed[start+cell]);
    }
   }
  }
 }
 return {id:row.id,slot:row.slot,name:row.name,covered:available,totalM2:row.area,
  shownM2:shown,unexposedM2:shown===null?null:Math.max(0,row.area-shown),
  shownPct:shown===null?null:percentage(shown,row.area),
  instantPct:available?percentage(s?.sample[frame]??0,row.area):null,
  maxPct:available?percentage(maxArea,row.area):null,
  accumulatedPct:available?percentage(accumulated,row.area):null,
  instantM2:available?s?.sample[frame]??0:null,maxM2:maxArea,accumulatedM2:accumulated,
  maxDepthM:depth==null?null:depth/100,maxSpeedMS:speed==null?null:speed/100,
  arrival,durationS:duration};
}

function thematicSnapshot(args){
 const standard=solution;
 if(args.config&&solution.threshold!==5){
  if(fixedSolution?.scenario!==solution.scenario){
   calculate(solution.scenario,5,[30,60,90]);
   fixedSolution=solution;
  }
  solution=fixedSolution;
 }
 try{return snapshot(args.frame,args.all,args.theme,args.stats,args.config);}
 finally{solution=standard;}
}
function details(slot,frame,all){
 const row=solution.bySlot.get(slot);
 if(!row)return null;
 const record=measure(row,frame,all);
 const wet=all?solution.envelope:solution.wet[frame];
 const series=row.series,period=all?source.times:source.times.slice(0,frame+1);
 return {...record,
  exposed:row.covered&&record.shownM2>0?row.hits.filter(h=>wet[h[0]]).flatMap(h=>h[2]):[],
  series:row.covered?{instant:period.map((_,i)=>percentage(series?.sample[i]??0,row.area)),
   cumulative:period.map((_,i)=>percentage(series?.cumulative[i]??0,row.area))}:null};
}

function report(args){
 const {slot,frame,all}=args;
 const rows=slot==null?Array.from(solution.bySlot.values()):[solution.bySlot.get(slot)].filter(Boolean);
 return rows.map(row=>measure(row,frame,all));
}

self.onmessage=async({data:{id,type,args}})=>{
 try{
  const start=performance.now();
  let result;
  if(type==='init')result=await load(args.proof);
  else if(type==='configure')result=calculate(args.scenario,args.threshold,args.cuts);
  else if(!solution)throw Error('Falta inicializar la exposición.');
  else if(type==='snapshot')result=thematicSnapshot(args);
  else if(type==='details')result=details(args.slot,args.frame,args.all);
  else if(type==='report')result=report(args);
  else throw Error('Operación desconocida.');
  self.postMessage({id,result,ms:performance.now()-start},result?.categories?[result.categories.buffer]:[]);
 }catch(error){self.postMessage({id,error:error.message});}
};
