'use strict';
const root='data/sangolqui-lahars/';
const remote='https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/';
const mirror='https://cdn.jsdelivr.net/gh/stevanjazziel-ui/geoportal-catastro@main/inundaciones-ecuador/';
const cache=new Map();
const surfaceAssets={
 materials:['building-materials-v1.bin.gz','fe7dfc426d1527db3cc0a74fd8104b7995adef018ade9b2281620f7de59cbe8d'],
 roofs:['building-roof-atlas-v2.bin.gz','4e240643a81ca5cc0be53fc6cb2bb01e92442435a7e9bc41bae492c586dc9dbc']
};
function surface(name,timeout){
 const [file,sha256]=surfaceAssets[name];
 return asset({file,sha256,url:remote+root+file},Uint8Array,timeout);
}
const arAssets={
 revision:['building-revision-20261124-v4.json.gz','ec7d036e62bca23ed23c420cee4b6a32aa176e960a81cef3820a03da571976a8'],
 lidar:['building-lidar-sangolqui-20261127-v1.json.gz','e0f52ddd17dc9f668f8c8c6c177a6b8677d628324380b51aaf3e238e413a939b'],
 audit:['confirmacion-retornos-edificios-20261128.json.gz','45d292c632f2e9b0fe86e50aa0138ef94f0cf4d7fa434796f154f2ca01440768'],
 campus:['referencia-lidar/ajustes-espe.json','6147745a3abdf92df29d03056348b0582af7e0a83c633365db7f02c599d5aa41']
};
function once(key,fn){
 if(!cache.has(key))cache.set(key,fn().catch(error=>{cache.delete(key);throw error;}));
 return cache.get(key);
}
async function fetchBytes(url,timeout=35000){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{
  const res=await fetch(url,{signal:controller.signal});
  if(!res.ok)throw Error('No se pudo abrir '+url.split('/').pop());
  return await res.arrayBuffer();
 }finally{clearTimeout(timer);}
}
async function asset(spec,Type,timeout){
 const {file,sha256,url}=spec, query=sha256?'?sha='+sha256.slice(0,16):'';
 const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 let bytes;
 if(url&&!local)bytes=await fetchBytes(url+query,timeout).catch(()=>fetchBytes(mirror+root+file+query,timeout));
 else bytes=await fetchBytes(root+file+query).catch(()=>fetchBytes(remote+root+file+query));
 if(sha256){
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  if(hash!==sha256)throw Error('El archivo '+file+' difiere de la versión publicada.');
 }
 if(file.endsWith('.gz'))bytes=await inflate(bytes);
 return Type?new Type(bytes):JSON.parse(new TextDecoder().decode(bytes));
}
function inflate(bytes){
 if(typeof DecompressionStream!=='undefined')
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 if(!self.fflate)importScripts('lahars-gzip.js?v=1');
 return self.fflate.gunzipSync(new Uint8Array(bytes)).buffer;
}
const manifest=key=>once('manifest-'+key,()=>asset({file:key==='pita'?'manifest.json':'manifest-cop30.json'}));
const relief=async (key)=>{
 const m=await manifest(key);
 return once('relief-'+key,async()=>JSON.parse(new TextDecoder().decode(await inflate(await fetchBytes('ar-relieve-'+m.cases[0].id+'.json.gz')))));
};
function trace(m){
 const c=m.cases[0];
 return {scenario:c.id,depth:c.sha256,peak:c.max_asset.sha256,geometry:m.geometry.sha256};
}
async function run(key){
 return once('run-'+key,async()=>{
  const m=await manifest(key), config=m.cases[0], n=m.cell_count, k=m.times_s.length;
  const [geometry,encoded,peak]=await Promise.all([asset(m.geometry,Float32Array),asset(config,Int32Array),asset(config.max_asset,Float32Array)]);
  if(geometry.length!==12*n||encoded.length!==5*n*k||peak.length!==3*n)throw Error('Archivos de simulación incompletos.');
  const depth=new Uint16Array(n*k),vertical=new Uint16Array(n*k),maxVertical=new Uint16Array(n);
  for(let t=0;t<k;t++){
   const source=t*5*n,target=t*n;
   for(let i=0;i<n;i++){
    const h=encoded[source+i]+(t?depth[target-n+i]:0);
    const v=encoded[source+4*n+i]+(t?vertical[target-n+i]:0);
    if(h<0||h>65535||v<0||v>65535)throw Error('Altura fuera del intervalo de almacenamiento.');
    depth[target+i]=h;vertical[target+i]=v;
    maxVertical[i]=Math.max(maxVertical[i],v);
   }
  }
  return {m,n,geometry,depth,vertical,peak,maxVertical};
 });
}
async function grid(scenario,sector){
 const main=scenario==='santa'?'santa':'pita';
 const [a,b,terrain]=await Promise.all([run(main),scenario==='both'?run('santa'):null,relief(main)]);
 const patch=terrain[sector], [w,s,e,n]=patch.bbox;
 const pairs=new Map();
 const sites=[];
 for(const [column,r] of [a,b].entries()){
  if(!r)continue;
  for(let i=0;i<r.n;i++){
   const j=i*12,g=r.geometry;
   const x=(g[j]+g[j+6])/2,y=(g[j+1]+g[j+7])/2;
   if(x<w||x>e||y<s||y>n)continue;
   const key=g[j]+','+g[j+1];
   const match=pairs.get(key);
   if(match){match[1]=i;continue;}
   const pair=column?[-1,i]:[i,-1];
   pairs.set(key,pair);
   sites.push(pair);
  }
 }
 if(b&&(b.m.times_s.length!==a.m.times_s.length||a.m.times_s.some((t,i)=>t!==b.m.times_s[i])))throw Error('Los tiempos de las dos corridas difieren.');
 const count=sites.length,k=a.m.times_s.length;
 const coords=new Float32Array(count*8), values=new Uint16Array((k+1)*2*count);
 for(let p=0;p<count;p++){
  const [i,j]=sites[p], r=i>=0?a:b, index=i>=0?i:j;
  const offset=index*12;
  for(let c=0;c<4;c++){
   coords[p*8+c*2]=r.geometry[offset+3*c];
   coords[p*8+c*2+1]=r.geometry[offset+3*c+1];
   if(i>=0&&j>=0&&(a.geometry[12*i+3*c]!==b.geometry[12*j+3*c]||a.geometry[12*i+3*c+1]!==b.geometry[12*j+3*c+1]))
    throw Error('Las geometrías de los ríos no se pueden combinar.');
  }
  for(let t=0;t<=k;t++){
   const all=t===k;
   const da=i<0?0:all?a.peak[i]:a.depth[t*a.n+i];
   const db=j<0?0:all?b.peak[j]:b.depth[t*b.n+j];
   const v=db>da?(all?b.maxVertical[j]:b.vertical[t*b.n+j]):i<0?0:all?a.maxVertical[i]:a.vertical[t*a.n+i];
   values[t*2*count+p]=Math.max(da,db);
   values[(t*2+1)*count+p]=v;
  }
 }
 const z=new Uint16Array(patch.dz.length);
 let height=0;
 for(let i=0;i<z.length;i++){height+=patch.dz[i];z[i]=height;}
 return {coords,values,terrain:{bbox:patch.bbox,side:patch.side,z},times:a.m.times_s,
  proof:{cadastre:a.m.buildings.sha256,revision:arAssets.revision[1],audit:arAssets.audit[1],campus:arAssets.campus[1],
   slots:53740,count:53164,...trace(a.m),other:b?trace(b.m):null}};
}
async function inventory(bounds){
 const result=await once('buildings',async()=>{
  const m=await manifest('pita');
  const [base,revision,heightData,review,campus,materials]=await Promise.all([
   asset(m.buildings),...Object.values(arAssets).map(([file,sha256])=>
    asset({file,sha256,url:remote+root+file},null,7500).catch(()=>null)),surface('materials',7500).catch(()=>null)
  ]);
  const rev=revision?.cadastre.includes(m.buildings.sha256)?revision:null;
  const audit=rev&&review?.revisionSha256===arAssets.revision[1]?review:null;
  const lidar=rev&&heightData?.revisionSha256===arAssets.revision[1]?heightData:null;
  const extras=[...(rev?.extras??[]),...(audit?.new??[])],rows=[];
  const duplicates=new Set(rev?.duplicateIndices);
  for(let slot=0;slot<base.features.length+extras.length;slot++){
   const local=slot<base.features.length;
   const row=local?base.features[slot]:extras[slot-base.features.length];
   const id=local?'cat-'+slot:row.osmId??row.id;
   if(duplicates.has(slot)||audit?.hide[id])continue;
   const fix=campus?.[id],topo=audit?.topology[id];
   const geom=fix?.geometry??topo?.geometry??row.geometry;
   const height=fix?.height??(Array.isArray(topo?.height)?null:topo?.height)??(local?lidar?.municipal[slot]:lidar?.complementary[id])??rev?.revisions?.[slot]?.[0]??row.properties?.height_m??row.height;
   if(!geom||!Number.isFinite(height)||height<=0)continue;
   const polygons=geom.type==='Polygon'?[geom.coordinates]:geom.coordinates;
   const roof=local&&materials?.[slot*5+3]?Array.from(materials.subarray(slot*5,slot*5+3)):row.roofColor??row.color;
   const floorCount=fix?.levels??(local?rev?.revisions?.[slot]?.[1]??row.properties?.floors:row.levels);
   rows.push({id,slot,height,polygons,roof,floorCount,name:fix?.name??null,lon:polygons[0][0][0][0],lat:polygons[0][0][0][1]});
  }
  return {rows,proofMatched:Boolean(rev&&audit&&campus),complete:Boolean(rev&&audit&&campus&&lidar)};
 });
 if(!result.complete)cache.delete('buildings');
 const [w,s,e,n]=bounds;
 return {...result,rows:result.rows.filter(r=>r.lon>=w&&r.lon<=e&&r.lat>=s&&r.lat<=n)};
}
self.onmessage=async({data:{id,type,args}})=>{
 try{
  const start=performance.now();
  const result=type==='grid'?await grid(args.scenario,args.sector):type==='roofs'?await surface('roofs'):await inventory(args.bounds);
  self.postMessage({id,result,ms:performance.now()-start},type==='grid'?[result.coords.buffer,result.values.buffer,result.terrain.z.buffer]:type==='roofs'?[result.buffer]:[]);
 }catch(error){self.postMessage({id,error:error.message});}
};
