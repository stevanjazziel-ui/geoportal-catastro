'use strict';

const FILE='data/sangolqui-lahars/exposicion-poblacion-cpv2022-v1.json.gz';
const DIGEST='2450b9060b326e2aa21ccec1f7d172ceafb4308ee9a12dacc7edb9bea883252a';
let dataset;
async function load(proof,scenario){
 if(!dataset){
  const suffix='?sha='+DIGEST.slice(0,16);
  const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  async function read(base){
   const reply=await fetch(base+FILE+suffix,{signal:AbortSignal.timeout(40000)});
   if(!reply.ok)throw Error('No se encontró el índice de exposición poblacional.');
   return reply.arrayBuffer();
  }
  const raw='https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/';
  const mirror='https://cdn.jsdelivr.net/gh/stevanjazziel-ui/geoportal-catastro@main/inundaciones-ecuador/';
  const bytes=local?await read(''):await read(raw).catch(()=>read(mirror));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  if(digest!==DIGEST)throw Error('El índice censal no coincide con su versión verificada.');
  if(typeof DecompressionStream==='function'){
   dataset=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }else{
   if(!self.fflate)importScripts('lahars-gzip.js?v=1');
   dataset=JSON.parse(new TextDecoder().decode(self.fflate.gunzipSync(new Uint8Array(bytes))));
  }
 }
 if(dataset.version!==1)throw Error('El formato del índice censal cambió.');
 const expected=scenario==='both'?['pita','santa']:[scenario];
 for(const key of expected){
  const reference=dataset.proof[key];
  if(!reference||Object.keys(reference).some(field=>reference[field]!==proof[key]?.[field]))
   throw Error('El índice censal corresponde a otra corrida del lahar.');
 }
 return {properties:dataset.properties,geometries:dataset.geometries,source:dataset.source,
  audit:dataset.audit,place:dataset.place,times:dataset.times,critical:dataset.critical,proof:dataset.proof,
  sectors:dataset.sectors,sites:dataset.infrastructure.sites};
}
function query({scenario,mode,frame,includeRoads}){
 const {frames,summary,first}=dataset.scenarios[scenario];
 const step=mode==='maximum'?0:frame;
 const {roadIds,...selected}=summary[mode][step];
 return {rows:frames[mode][step],summary:selected,arrival:first,
  roadCoordinates:includeRoads?roadIds.map(i=>dataset.infrastructure.roads[i]):null,
  chart:(mode==='instant'?summary.instant:summary.cumulative).map(row=>row.people)};
}
function building({slot}){
 const record=dataset.records[slot];
 if(!record)return null;
 const [use,floors,parts]=record;
 const census=parts.map(([i])=>dataset.properties[i][0]);
 const linked=parts.filter(([i,w])=>w!=null&&dataset.properties[i][1]!=null);
 const inhabitants=linked.length?linked.reduce((sum,[i,w])=>sum+dataset.properties[i][1]*w,0):null;
 return {use,floors,census,inhabitants,partial:linked.length>0&&linked.length!==parts.length};
}
self.onmessage=async({data:{id,type,args}})=>{
 try{
  const result=type==='init'?await load(args.proof,args.scenario):type==='building'?building(args):query(args);
  self.postMessage({id,result});
 }catch(error){self.postMessage({id,error:error.message});}
};
