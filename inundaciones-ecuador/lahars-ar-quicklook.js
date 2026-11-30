import * as T from 'three';
import {USDZExporter} from 'three/addons/exporters/USDZExporter.js';

const tones=[0xffd47b,0xf2964c,0xb9502e].map(hex=>new T.Color(hex));
const valleyBounds=[-78.54376983642578,-0.7159354090690613,-78.24987030029297,-0.23749671876430511];
export function loadBackdrop(){
 return new Promise(resolve=>{
  const image=new Image();
  const done=result=>{
   clearTimeout(timer);
   image.onload=image.onerror=null;
   resolve(result);
  };
  const timer=setTimeout(()=>done(null),7000);
  image.onload=()=>done(image);
  image.onerror=()=>done(null);
  image.src=new URL('./ar-sentinel-valle.webp?v=20261130',import.meta.url).href;
 });
}
const material=color=>new T.MeshStandardMaterial({color,roughness:.92});
function classify(rgb,at){
 let best=0,minimum=Infinity;
 for(let i=0;i<tones.length;i++){
  const color=tones[i],d=(rgb[at]-color.r)**2+(rgb[at+1]-color.g)**2+(rgb[at+2]-color.b)**2;
  if(d<minimum){minimum=d;best=i;}
 }
 return best;
}
function groundMap(reference,backdrop){
 const {z,side}=reference;
 const textureCanvas=document.createElement('canvas');
 textureCanvas.width=textureCanvas.height=768;
 const context=textureCanvas.getContext('2d');
 const shade=document.createElement('canvas');
 shade.width=shade.height=side;
 const ctx=shade.getContext('2d'),raster=ctx.createImageData(side,side),pixels=raster.data;
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){
  const i=y*side+x,at=i*4;
  const light=T.MathUtils.clamp((z[i]-z[y*side+Math.max(0,x-1)])/210,-.26,.27);
  const high=T.MathUtils.clamp((z[i]/10-2400)/3300,0,1);
  pixels[at]=118+high*82+light*92;pixels[at+1]=129+high*55+light*91;
  pixels[at+2]=88+high*80+light*85;pixels[at+3]=255;
 }
 ctx.putImageData(raster,0,0);
 context.drawImage(shade,0,0,768,768);
 if(backdrop){
  const [west,south,east,north]=reference.bbox;
  const [baseWest,baseSouth,baseEast,baseNorth]=valleyBounds;
  const scaleX=768/(east-west),scaleY=768/(north-south);
  context.drawImage(backdrop,(baseWest-west)*scaleX,(north-baseNorth)*scaleY,
   (baseEast-baseWest)*scaleX,(baseNorth-baseSouth)*scaleY);
 }
 return {textureCanvas,context};
}
function addFlow(group,flow,ground,context){
 const {positions,rgb,edges}=flow.userData,count=flow.geometry.drawRange.count;
 if(count===0)return;
 const color=tones.map(t=>t.getStyle());
 const withHeight=count<=12000*12;
 const verts=[[],[],[]],triangles=[[],[],[]],bounds=ground.geometry.boundingBox;
 const dX=bounds.max.x-bounds.min.x,dZ=bounds.max.z-bounds.min.z;
 for(let i=0;i<count;i+=12){
  const first=edges[i],band=classify(rgb,(first+4)*3);
  if(withHeight){
   const base=verts[band].length/3;
   for(let j=0;j<15;j++)verts[band].push(positions[first*3+j]);
   for(let j=0;j<12;j+=3){
    const a=edges[i+j],b=edges[i+j+1],c=edges[i+j+2];
    const dx=positions[b*3]-positions[a*3],dz=positions[b*3+2]-positions[a*3+2];
    const upward=dz*(positions[c*3]-positions[a*3])>=dx*(positions[c*3+2]-positions[a*3+2]);
    triangles[band].push(base+a-first,base+(upward?b:c)-first,base+(upward?c:b)-first);
   }
  }else{
   context.fillStyle=color[band];
   context.beginPath();
   for(let j=0;j<4;j++){
    const a=(first+j)*3, x=(positions[a]-bounds.min.x)/dX*768,y=(positions[a+2]-bounds.min.z)/dZ*768;
    if(j)context.lineTo(x,y);else context.moveTo(x,y);
   }
   context.fill();
  }
 }
 if(withHeight)for(let col=0;col<3;col++){
  if(!verts[col].length)continue;
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(verts[col],3));
  geo.setIndex(triangles[col]);geo.computeVertexNormals();
  group.add(new T.Mesh(geo,material(tones[col])));
 }
}
function groundHeight(ground,reference){
 const {side,step,span}=reference;
 const dim=Math.ceil((side-1)/step)+1;
 const xyz=ground.geometry.attributes.position;
 const {min,max}=ground.geometry.boundingBox;
 return (x,z)=>{
  const u=T.MathUtils.clamp((x-min.x)/(max.x-min.x),0,1)*(side-1);
  const v=T.MathUtils.clamp((z-min.z)/(max.z-min.z),0,1)*(side-1);
  const column=Math.min(dim-2,Math.floor(u/step)),row=Math.min(dim-2,Math.floor(v/step));
  const fx=(u-column*step)/Math.min(step,side-1-column*step);
  const fz=(v-row*step)/Math.min(step,side-1-row*step);
  const id=row*dim+column;
  const nw=xyz.getY(id),ne=xyz.getY(id+1),sw=xyz.getY(id+dim),se=xyz.getY(id+dim+1);
  const y=fx+fz<=1?nw+(ne-nw)*fx+(sw-nw)*fz:se+(sw-se)*(1-fx)+(ne-se)*(1-fz);
  return y+1/span;
 };
}
function addAdvance(group,flow,ground,reference,{times,values}){
 const {positions,count,lookup}=flow.userData;
 const groundY=groundHeight(ground,reference);
 const phases=times.map(()=>null);
 const clock=new Map(),palette=tones.map(material);
 const envelope=times.length*2*count;
 for(let cell=0;cell<count;cell++){
  let arrival=0;
  while(arrival<times.length&&values[arrival*2*count+cell]<5)arrival++;
  if(arrival===times.length)continue;
  const depth=values[envelope+cell];
  const band=depth<50?0:depth<200?1:2;
  const phase=phases[arrival]??(phases[arrival]=[]);
  const bin=phase[band]??(phase[band]={points:[],faces:[],vertices:new Map()});
  const corners=[];
  for(let corner=0;corner<4;corner++){
   const key=lookup[cell*4+corner];
   let vertex=bin.vertices.get(key);
   if(vertex===undefined){
    vertex=bin.points.length/3;
    const at=(cell*5+corner)*3,x=positions[at],z=positions[at+2];
    bin.points.push(x,groundY(x,z),z);
    bin.vertices.set(key,vertex);
   }
   corners.push(vertex);
  }
  const [a,b,c,d]=corners;
  const x=(bin.points[b*3]-bin.points[a*3])*(bin.points[c*3+2]-bin.points[a*3+2]);
  const z=(bin.points[b*3+2]-bin.points[a*3+2])*(bin.points[c*3]-bin.points[a*3]);
  bin.faces.push(...(z>x?[a,b,c,a,c,d]:[a,c,b,a,d,c]));
 }
 for(const [frame,phase] of phases.entries()){
  if(!phase)continue;
  for(const [band,bin] of phase.entries()){
   if(!bin)continue;
   const geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.Float32BufferAttribute(bin.points,3));
   geometry.setIndex(bin.faces);geometry.computeVertexNormals();
   const mesh=new T.Mesh(geometry,palette[band]);
   group.add(mesh);
   if(frame)clock.set(mesh.id,Math.round((times[frame]-times[0])/6));
  }
 }
 return {clock,end:Math.round((times[times.length-1]-times[0])/6)+30,palette};
}
async function animatePackage(pack,{clock,end}){
 const {unzipSync,zipSync,strFromU8,strToU8}=await import('three/addons/libs/fflate.module.js');
 const files=unzipSync(pack),root='model.usda';
 let replaced=0;
 const stage=strFromU8(files[root]).replace('upAxis = "Y"',[
  'upAxis = "Y"','startTimeCode = 0','endTimeCode = '+end,'timeCodesPerSecond = 30','autoPlay = false'
 ].join('\n\t')).replace(/(def Xform "Object_(\d+)"[^{]*\{[^}]*?)xformOpOrder = \["xformOp:transform"\]/g,(whole,prefix,id)=>{
  const tick=clock.get(Number(id));
  if(tick===undefined)return whole;
  replaced++;
  // A tiny scale keeps the hidden mesh inside the tabletop bounds until arrival.
  const hidden='(0.00001, 0.00001, 0.00001)';
  const scale='float3 xformOp:scale.timeSamples = { 0: '+hidden+', '+(tick-1)+': '+hidden+', '+tick+': (1, 1, 1) }';
  return prefix.replace('uniform token[] ',scale+'\n\tuniform token[] ')+'xformOpOrder = ["xformOp:scale", "xformOp:transform"]';
 });
 if(replaced!==clock.size)throw Error('No se pudo incluir el avance en el modelo USDZ.');
 files[root]=strToU8(stage);
 let offset=0;
 for(const [filename,part] of Object.entries(files)){
  const header=30+filename.length,withoutPadding=offset+header;
  // Each USDZ entry must start at a 64 byte boundary. The extra field has a four-byte header.
  const padding=(64-(withoutPadding+4)%64)%64;
  files[filename]=[part,{extra:{12345:new Uint8Array(padding)}}];
  offset=withoutPadding+4+padding+part.length;
 }
 return zipSync(files,{level:0});
}
function finishTexture(roof){
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=64;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle=roof?'#b6b7b0':'#c6bba7';ctx.fillRect(0,0,64,64);
 if(roof){
  ctx.fillStyle='#9c9e96';
  for(let x=0;x<64;x+=6)ctx.fillRect(x,0,1,64);
 }else{
  ctx.fillStyle='#a49882';ctx.fillRect(0,1,64,2);
  ctx.fillStyle='#3d4f53';ctx.fillRect(11,17,41,27);
  ctx.fillStyle='#9fa9a6';ctx.fillRect(30,17,2,27);
 }
 const map=new T.CanvasTexture(canvas);
 map.colorSpace=T.SRGBColorSpace;
 map.wrapS=map.wrapT=T.RepeatWrapping;
 return map;
}
function addBuildings(group,{geometry,slots,atlas}){
 const {position,normal,finish,aerialUV,aerialValid}=geometry.attributes;
 const bins=Array.from({length:4},()=>({positions:[],normals:[],uv:[]}));
 const included=new Set();
 for(let i=0;i+2<slots.length;i+=3){
  if(!included.has(slots[i])&&included.size>=450)break;
  included.add(slots[i]);
  const top=normal.getY(i)>.6;
  const band=top?(atlas&&aerialValid.getX(i)>.5?0:1):finish.getW(i)>.5?2:3;
  const dst=bins[band];
  for(let j=i;j<i+3;j++){
   dst.positions.push(position.getX(j),position.getY(j),position.getZ(j));
   dst.normals.push(normal.getX(j),normal.getY(j),normal.getZ(j));
   if(band===0)dst.uv.push(aerialUV.getX(j),1-aerialUV.getY(j));
   else if(top)dst.uv.push(position.getX(j)*180,position.getZ(j)*180);
   else dst.uv.push(finish.getX(j),finish.getY(j));
  }
 }
 const maps=[];
 for(const [band,bin] of bins.entries()){
  if(!bin.positions.length)continue;
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(bin.positions,3));
  geo.setAttribute('normal',new T.Float32BufferAttribute(bin.normals,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(bin.uv,2));
  const finish=material(band===3?0xc6bba7:0xffffff);
  if(band===0){
   finish.map=new T.CanvasTexture(atlas);
   finish.map.colorSpace=T.SRGBColorSpace;
  }else if(band!==3)finish.map=finishTexture(band===1);
  if(finish.map)maps.push(finish.map);
  group.add(new T.Mesh(geo,finish));
 }
 return maps;
}
export async function buildQuickLook({terrain,flow,reference,buildings,backdrop,timeline}){
 const group=new T.Group(),surface=terrain.clone();
 const {textureCanvas,context}=groundMap(reference,backdrop);
 const texture=new T.CanvasTexture(textureCanvas);
 texture.colorSpace=T.SRGBColorSpace;
 const ground=new T.Mesh(surface,material(0xffffff));
 ground.geometry.computeBoundingBox();ground.material.map=texture;
 group.add(ground);
 const animation=flow&&timeline?addAdvance(group,flow,ground,reference,timeline):null;
 if(flow&&!animation)addFlow(group,flow,ground,context);
 if(backdrop){
  const credit='Contains modified Copernicus Sentinel data 2025';
  context.font='12px sans-serif';
  context.fillStyle='#252e28';
  context.fillRect(0,746,context.measureText(credit).width+16,22);
  context.fillStyle='#fff';
  context.fillText(credit,8,761);
 }
 const buildingMaps=buildings?addBuildings(group,buildings):[];
 group.scale.setScalar(.48);
 group.updateMatrixWorld(true);
 try{
  const pack=await new USDZExporter().parse(group,{quickLookCompatible:true});
  return new Blob([animation?await animatePackage(pack,animation):pack],{type:'model/vnd.usdz+zip'});
 }finally{
  const materials=new Set(animation?.palette);
  group.traverse(object=>{
   object.geometry?.dispose();
   if(object.material)materials.add(object.material);
  });
  for(const finish of materials)finish.dispose();
  texture.dispose();
  for(const map of buildingMaps)map.dispose();
 }
}
