'use strict';
// node verificar_ar.cjs <dist/data/sangolqui-lahars> <inundaciones-ecuador>
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const zlib=require('node:zlib');
const {webcrypto}=require('node:crypto');
const [dataDir,siteDir]=process.argv.slice(2);
const file=(dir,name)=>fs.readFileSync(path.join(dir,name));
const parse=(dir,name)=>JSON.parse(file(dir,name));
const manifest={pita:parse(dataDir,'manifest.json'),santa:parse(dataDir,'manifest-cop30.json')};
const ar=new Map();
for(const key of Object.keys(manifest)){
 const m=manifest[key], c=m.cases[0];
 for(const name of [m.geometry.file,c.file,c.max_asset.file])ar.set(name,file(dataDir,name));
}
for(const name of ['manifest.json','manifest-cop30.json'])ar.set(name,file(dataDir,name));
for(const m of Object.values(manifest)){
 const name='ar-relieve-'+m.cases[0].id+'.json.gz';
 ar.set(name,file(siteDir,name));
}
const fetch=async url=>{
 const name=String(url).split('?')[0].split('/').pop();
 const body=ar.get(name);
 return new Response(body,{status:body?200:404});
};
const context=vm.createContext({fetch,Response,Blob,DecompressionStream,TextDecoder,crypto:webcrypto,AbortSignal,
 location:{hostname:'localhost'},Float32Array,Uint16Array,Int32Array,Map,self:{},performance});
vm.runInContext(file(siteDir,'lahars-ar-data.js').toString(),context);
const k=manifest.pita.times_s.length;
const source={};
for(const [key,m] of Object.entries(manifest)){
 const c=m.cases[0],n=m.cell_count;
 const inflate=name=>zlib.gunzipSync(ar.get(name));
 const tensor=(b,Type)=>new Type(b.buffer,b.byteOffset,b.byteLength/Type.BYTES_PER_ELEMENT);
 const geo=tensor(inflate(m.geometry.file),Float32Array);
 const raw=tensor(inflate(c.file),Int32Array);
 const peak=tensor(inflate(c.max_asset.file),Float32Array);
 for(let t=1;t<k;t++)for(let j=0;j<5*n;j++)raw[t*5*n+j]+=raw[(t-1)*5*n+j];
 const map=new Map();
 for(let i=0;i<n;i++)map.set(geo[i*12]+','+geo[i*12+1],i);
 const vMax=new Int32Array(n);
 for(let t=0;t<k;t++)for(let i=0;i<n;i++)vMax[i]=Math.max(vMax[i],raw[t*5*n+4*n+i]);
 source[key]={n,geo,raw,peak,map,vMax};
}
function sample(run,i,t){
 if(i===undefined)return [0,0];
 const offset=t*5*run.n;
 return t===k?[run.peak[i],run.vMax[i]]:[run.raw[offset+i],run.raw[offset+4*run.n+i]];
}
(async()=>{
 for(const scope of ['pita','santa','both']){
  for(const sector of ['valle','espe','rafael','caldera']){
   const grid=await context.grid(scope,sector);
   const n=grid.coords.length/8;
   assert(n>0);
   assert.equal(grid.values.length,(k+1)*2*n);
   const [w,s,e,no]=grid.terrain.bbox;
   for(let i=0;i<n;i++){
    const c=grid.coords,j=i*8,key=c[j]+','+c[j+1];
    assert((c[j]+c[j+4])/2>=w&&(c[j]+c[j+4])/2<=e);
    assert((c[j+1]+c[j+5])/2>=s&&(c[j+1]+c[j+5])/2<=no);
    const a=source[scope==='santa'?'santa':'pita'],b=scope==='both'?source.santa:null;
    const p=a.map.get(key),q=b?.map.get(key);
    assert(p!==undefined||q!==undefined);
    for(let m=0;m<4;m++){
     const ref=p===undefined?b:a, idx=p??q;
     assert.equal(c[j+2*m],ref.geo[12*idx+3*m]);
     assert.equal(c[j+2*m+1],ref.geo[12*idx+3*m+1]);
    }
    for(let t=0;t<=k;t++){
     const [da,va]=sample(a,p,t),[db,vb]=sample(b,q,t);
     assert.equal(grid.values[t*2*n+i],Math.max(da,db));
     assert.equal(grid.values[(t*2+1)*n+i],db>da?vb:va);
    }
   }
   console.log(scope,sector,n,'celdas, 51 instantes y máximo verificados');
  }
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
