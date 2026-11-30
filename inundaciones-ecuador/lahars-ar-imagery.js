import * as T from 'three';

const municipal='https://geoide.ruminahui.gob.ec/image/rest/services/';
const services={
 base:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
 urban:municipal+'ortofoto_urbano_gadmur/MapServer',
 rural:municipal+'ortoimagen_rural_gadmur/MapServer'
};

async function aerial(layer,bbox,width,height,signal){
 const params=new URLSearchParams({bbox:bbox.join(','),bboxSR:4326,imageSR:4326,
  size:width+','+height,format:layer==='base'?'jpg':'png32',transparent:layer!=='base',f:'image'});
 const response=await fetch(services[layer]+'/export?'+params,{signal});
 if(!response.ok||!response.headers.get('Content-Type')?.startsWith('image/'))throw Error('Imagen sin cobertura');
 const blob=await response.blob();
 const url=URL.createObjectURL(blob);
 try{
  const image=new Image();
  image.src=url;
  await image.decode();
  return image;
 }finally{URL.revokeObjectURL(url);}
}

export async function photo(bbox,sector,size,sourceSignal){
 const [w,s,e,n]=bbox;
 const ratio=(e-w)/(n-s),width=Math.max(1,Math.round(size*Math.min(1,ratio))),height=Math.max(1,Math.round(size*Math.min(1,1/ratio)));
 const request=new AbortController();
 const abort=()=>request.abort();
 const timer=setTimeout(abort,16000);
 sourceSignal.addEventListener('abort',abort,{once:true});
 if(sourceSignal.aborted)abort();
 const {signal}=request;
 const overlay=sector==='valle'||sector==='caldera'?'rural':'urban';
 const [base,local]=await Promise.all([aerial('base',bbox,width,height,signal).catch(()=>null),
  overlay?aerial(overlay,bbox,width,height,signal).catch(()=>null):null]).finally(()=>{
  clearTimeout(timer);sourceSignal.removeEventListener('abort',abort);
 });
 if(sourceSignal.aborted||(!base&&!local))return null;
 const canvas=document.createElement('canvas');
 canvas.width=width;canvas.height=height;
 const context=canvas.getContext('2d');
 context.fillStyle='#8c8c73';context.fillRect(0,0,width,height);
 if(base)context.drawImage(base,0,0);
 if(local)context.drawImage(local,0,0);
 const texture=new T.CanvasTexture(canvas);
 texture.colorSpace=T.SRGBColorSpace;
 texture.anisotropy=4;
 const credits=[local?'Ortofoto GAD Rumiñahui':null,base?'Imagen © Esri y proveedores':null].filter(Boolean).join(' · ');
 return {texture,credits,municipalImage:local};
}

export async function roofAtlas(packed){
 const count=20463;
 const v=new DataView(packed.buffer,packed.byteOffset,packed.byteLength);
 const width=v.getUint16(0,true),height=v.getUint16(2,true),offset=4+count*6;
 if(!width||!height||width>4096||height>4096||packed.byteLength!==offset+3*width*height)throw Error('Atlas de cubiertas incompleto');
 const atlas=document.createElement('canvas');
 const w=Math.min(2048,width),h=Math.min(2048,height);
 atlas.width=w;atlas.height=h;
 const ctx=atlas.getContext('2d'),image=ctx.createImageData(w,h),pixels=image.data;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=offset+(Math.floor((y+.5)*height/h)*width+Math.floor((x+.5)*width/w))*3;
  const b=(y*w+x)*4;
  pixels[b]=packed[a];pixels[b+1]=packed[a+1];pixels[b+2]=packed[a+2];pixels[b+3]=255;
 }
 ctx.putImageData(image,0,0);
 const texture=new T.CanvasTexture(atlas);
 texture.flipY=false;
 const regions=new Uint16Array(count*3);
 for(let i=0;i<regions.length;i++)regions[i]=v.getUint16(4+i*2,true);
 texture.colorSpace=T.SRGBColorSpace;
 texture.minFilter=T.LinearFilter;texture.magFilter=T.LinearFilter;texture.needsUpdate=true;
 return {texture,width,height,index:slot=>{
  if(slot>=count)return null;
  const p=slot*3,size=regions[p+2];
  return size?[regions[p],regions[p+1],size]:null;
 }};
}
