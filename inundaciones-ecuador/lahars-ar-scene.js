import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const brown=[0xffd47b,0xf2964c,0xb9502e].map(c=>new T.Color(c));
const buildingColor=new T.Color(0xd3c7ab);
const selection=new T.MeshBasicMaterial({color:0x50d2cd,wireframe:true,depthTest:false});
const exposed=new T.MeshBasicMaterial({color:0xe7343e,transparent:true,opacity:.8,side:T.DoubleSide,depthWrite:false});

export function makeScene(stage,onPick){
 const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
 renderer.xr.enabled=true;
 renderer.xr.setReferenceSpaceType('local');
 stage.append(renderer.domElement);
 const scene=new T.Scene();
 const camera=new T.PerspectiveCamera(42,1,.001,350);
 const orbit=new OrbitControls(camera,renderer.domElement);
 orbit.enableDamping=true;
 orbit.maxPolarAngle=Math.PI*.48;
 const anchor=new T.Group(), model=new T.Group(), content=new T.Group();
 anchor.add(model);model.add(content);scene.add(anchor,new T.HemisphereLight(0xfff8e7,0x665e51,2.05));
 const sun=new T.DirectionalLight(0xffe4c5,2.2);
 sun.position.set(-3,8,5);scene.add(sun);
 const ray=new T.Raycaster(), pointer=new T.Vector2();
 let reference,ground,flow,blocks,selected,intersection,lines;
 let renderScale=1.3,angle=0,quality=1,adaptive=false,markers,spatial=null,rootMode='3d';
 let shapeBySlot=new Map(),slots;
 scene.background=new T.Color(0xe6ebe6);

 function resize(){
  if(renderer.xr.isPresenting)return;
  camera.aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio,quality));
  renderer.setSize(stage.clientWidth,stage.clientHeight,false);
 }
 new ResizeObserver(resize).observe(stage);
 function drop(node){
  if(!node)return;
  node.removeFromParent();
  node.traverse(object=>{
   object.geometry?.dispose();
   object.material?.map?.dispose();
   if(object.material&&!([selection,exposed].includes(object.material)))object.material.dispose();
  });
 }
 function reset(){
  if(rootMode!=='3d')return;
  camera.position.set(1.45,1.65,2);
  orbit.target.set(0,0,0);
  orbit.update();
 }
 reset();
 function setQuality(value,automatic){quality=value;adaptive=automatic;resize();}
 function representation(scale,rotation){
  model.scale.setScalar(rootMode==='3d'?renderScale:scale);
  model.rotation.y=rotation;
  angle=rotation;
 }
 representation(.45,0);
 function setMode(mode){
  rootMode=mode;
  orbit.enabled=mode==='3d';
  scene.background=mode==='3d'?new T.Color(0xe6ebe6):null;
  anchor.visible=mode==='3d';
  anchor.matrixAutoUpdate=mode==='3d';
  anchor.position.set(0,0,0);anchor.quaternion.identity();anchor.updateMatrix();
  anchor.matrixWorldNeedsUpdate=true;
  if(mode==='3d'){spatial=null;representation(1,angle);reset();}
  return anchor;
 }
 function view(){
  return rootMode==='marker'?markers:camera;
 }
 let previous=0,slow=0,lastAdjustment=0;
 renderer.setAnimationLoop((t,frame)=>{
  if(adaptive&&!frame&&t-lastAdjustment>1500&&rootMode==='marker'&&quality>.65){
   slow=t-previous>45?slow+1:Math.max(0,slow-1);
   if(slow>15){quality=Math.max(.65,quality-.15);resize();lastAdjustment=t;slow=0;}
  }
  previous=t;
  if(rootMode==='3d')orbit.update();
  spatial?.(t,frame);
  renderer.render(scene,view());
 });
 function meters(lon,lat){
  const {lon0,lat0,kx,kz,span}=reference;
  return [(lon-lon0)*kx/span,(lat0-lat)*kz/span];
 }
 function sample(lon,lat){
  const {side,z,bbox:[w,s,e,n],base,span}=reference;
  const gx=T.MathUtils.clamp((lon-w)/(e-w)*(side-1),0,side-1);
  const gy=T.MathUtils.clamp((n-lat)/(n-s)*(side-1),0,side-1);
  const x=Math.min(side-2,Math.floor(gx)),y=Math.min(side-2,Math.floor(gy));
  const dx=gx-x,dy=gy-y,j=y*side+x;
  const level=T.MathUtils.lerp(T.MathUtils.lerp(z[j],z[j+1],dx),T.MathUtils.lerp(z[j+side],z[j+side+1],dx),dy)/10;
  return (level-base)/span;
 }
 function setGrid(terrain,coords,stride){
  [ground,flow,blocks,selected,intersection,lines].forEach(drop);
  shapeBySlot.clear();blocks=selected=intersection=lines=null;
  const [w,s,e,n]=terrain.bbox,lon0=(w+e)/2,lat0=(s+n)/2,phi=T.MathUtils.degToRad(lat0);
  const a=6378137,e2=.00669437999014,p=Math.sqrt(1-e2*Math.sin(phi)**2);
  const kx=(Math.PI/180)*a*Math.cos(phi)/p,kz=(Math.PI/180)*a*(1-e2)/p**3;
  const span=Math.max((e-w)*kx,(n-s)*kz);
  const base=terrain.z.reduce((min,z)=>Math.min(min,z),Infinity)/10;
  reference={...terrain,lon0,lat0,kx,kz,span,base};
  const {side,z}=terrain, step=Math.min(stride,side-1);
  const columns=[];
  for(let i=0;i<side-1;i+=step)columns.push(i);
  columns.push(side-1);
  const verts=[],colors=[],indices=[];
  const dim=columns.length, shade=new T.Color();
  for(const y of columns)for(const x of columns){
   const xy=meters(T.MathUtils.lerp(w,e,x/(side-1)),T.MathUtils.lerp(n,s,y/(side-1)));
   const h=z[y*side+x]/10;
   verts.push(xy[0],(h-base)/span,xy[1]);
   shade.setRGB(.38+.14*T.MathUtils.clamp((h-2300)/3400,0,1),.43+.08*T.MathUtils.clamp((h-2300)/3400,0,1),.31);
   colors.push(shade.r,shade.g,shade.b);
  }
  for(let y=0;y<dim-1;y++)for(let x=0;x<dim-1;x++){
   const j=y*dim+x;
   indices.push(j,j+dim,j+1,j+1,j+dim,j+dim+1);
  }
  const relief=new T.BufferGeometry();
  relief.setAttribute('position',new T.Float32BufferAttribute(verts,3));
  relief.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  relief.setIndex(indices);relief.computeVertexNormals();
  ground=new T.Mesh(relief,new T.MeshLambertMaterial({vertexColors:true}));
  content.add(ground);

  const count=coords.length/8, positions=new Float32Array(count*15), rgb=new Float32Array(positions.length);
  const heights=new Float32Array(count*5), lookup=new Uint32Array(count*4), vertexKeys=new Map();
  const sides=new Int32Array(count*4).fill(-1), edgeKeys=new Map();
  for(let i=0;i<count;i++){
   let cx=0,cz=0,lon=0,lat=0;
   for(let j=0;j<4;j++){
    const k=i*8+j*2,x=coords[k],y=coords[k+1],point=meters(x,y),key=x+','+y;
    const vertex=vertexKeys.has(key)?vertexKeys.get(key):vertexKeys.size;
    vertexKeys.set(key,vertex);lookup[i*4+j]=vertex;
    const at=i*15+j*3,base=sample(x,y)+.25/span;
    positions[at]=point[0];positions[at+1]=base;positions[at+2]=point[1];
    heights[i*5+j]=base;
    cx+=point[0]/4;cz+=point[1]/4;lon+=x/4;lat+=y/4;
   }
   const middle=sample(lon,lat)+.25/span;
   positions.set([cx,middle,cz],i*15+12);heights[i*5+4]=middle;
   for(let j=0;j<4;j++){
    const edge=i*4+j,u=lookup[edge],v=lookup[i*4+(j+1)%4],key=Math.min(u,v)+','+Math.max(u,v);
    if(edgeKeys.has(key)){const other=edgeKeys.get(key);sides[other]=i;sides[edge]=other>>2;edgeKeys.delete(key);}
    else edgeKeys.set(key,edge);
   }
  }
  const edges=new Uint32Array(count*12);
  const mesh=new T.BufferGeometry();
  mesh.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));
  mesh.setAttribute('color',new T.BufferAttribute(rgb,3).setUsage(T.DynamicDrawUsage));
  mesh.setIndex(new T.BufferAttribute(edges,1).setUsage(T.DynamicDrawUsage));
  mesh.setDrawRange(0,0);
  flow=new T.Mesh(mesh,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,transparent:true,depthWrite:false}));
  flow.frustumCulled=false;flow.renderOrder=1;content.add(flow);
  flow.userData={count,positions,rgb,edges,heights,lookup,sides,
   sum:new Float32Array(vertexKeys.size),totals:new Uint8Array(vertexKeys.size),bank:new Uint8Array(vertexKeys.size)};
 }
 function renderFlow(values,f,opacity){
  if(!flow)return;
  const {count,positions,rgb,edges,heights,lookup,sides,sum,totals,bank}=flow.userData;
  sum.fill(0);totals.fill(0);bank.fill(0);
  const start=f*2*count;
  for(let i=0;i<count;i++){
   if(values[start+i]<5)continue;
   const vertical=values[start+count+i],j=i*4;
   for(let e=0;e<4;e++){
    const v=lookup[j+e],neighbor=sides[j+e];
    sum[v]+=vertical;totals[v]++;
    if(neighbor<0||values[start+neighbor]<5){bank[v]=1;bank[lookup[j+(e+1)%4]]=1;}
   }
  }
  let N=0;
  for(let i=0;i<count;i++){
   const depth=values[start+i];
   if(depth<5)continue;
   const color=brown[depth<50?0:depth<200?1:2],j=i*5;
   for(let k=0;k<5;k++){
    const v=lookup[i*4+k],cm=k===4?values[start+count+i]:bank[v]?0:sum[v]/totals[v];
    const at=(j+k)*3;
    positions[at+1]=heights[j+k]+cm/(100*reference.span);
    rgb[at]=color.r;rgb[at+1]=color.g;rgb[at+2]=color.b;
   }
   for(let e=0;e<4;e++){edges[N++]=j+e;edges[N++]=j+(e+1)%4;edges[N++]=j+4;}
  }
  flow.geometry.setDrawRange(0,N);
  flow.geometry.attributes.position.needsUpdate=true;
  flow.geometry.attributes.color.needsUpdate=true;
  flow.geometry.index.needsUpdate=true;
  flow.material.opacity=opacity;
 }
 function path(ring){
  return ring.map(([x,y])=>{const [a,b]=meters(x,y);return new T.Vector2(a,-b);});
 }
 function footprint(rings){
  const shape=new T.Shape(path(rings[0]));
  shape.holes=rings.slice(1).map(r=>new T.Path(path(r)));
  return shape;
 }
 function meshFor(row,flat=false){
  const base=sample(row.lon,row.lat),result=[];
  for(const rings of row.polygons){
   const shape=footprint(rings);
   const geometry=flat?new T.ShapeGeometry(shape):new T.ExtrudeGeometry(shape,{depth:row.height/reference.span,bevelEnabled:false});
   geometry.clearGroups();
   geometry.rotateX(-Math.PI/2);
   geometry.translate(0,base+(flat?row.height/reference.span+.8/reference.span:0),0);
   result.push(geometry.index?geometry.toNonIndexed():geometry);
   if(geometry.index)geometry.dispose();
  }
  return result;
 }
 function setBuildings(rows,limit,preferred){
  drop(blocks);drop(selected);drop(intersection);
  blocks=selected=intersection=null;shapeBySlot=new Map();
  const parts=[],slotIDs=[];
  // Largest footprints stay visible when the mobile quality budget is lower.
  function footprintArea(row){
   const ring=row.polygons[0][0];
   return Math.abs(ring.reduce((a,[x,y],i)=>a+(x-row.lon)*(ring[(i+1)%ring.length][1]-row.lat)-(y-row.lat)*(ring[(i+1)%ring.length][0]-row.lon),0));
  }
  const visible=rows.map(row=>({row,area:footprintArea(row)})).sort((a,b)=>Number(b.row.id===preferred)-Number(a.row.id===preferred)||b.area-a.area).slice(0,limit);
  for(const {row} of visible){
   const pieces=meshFor(row);
   if(!pieces.length)continue;
   shapeBySlot.set(row.slot,row);
   for(const geometry of pieces){
    const n=geometry.getAttribute('position').count;
    const rgb=new Float32Array(n*3);
    geometry.deleteAttribute('uv');
    for(let i=0;i<n;i++){rgb.set([buildingColor.r,buildingColor.g,buildingColor.b],i*3);slotIDs.push(row.slot);}
    geometry.setAttribute('color',new T.BufferAttribute(rgb,3));parts.push(geometry);
   }
  }
  if(parts.length){
   const geo=mergeGeometries(parts);
   parts.forEach(g=>g.dispose());
   slots=Uint32Array.from(slotIDs);
   blocks=new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true}));
   content.add(blocks);
  }
 }
 function tint(categories,colors){
  if(!blocks)return;
  const palette=colors?.map(c=>new T.Color(c));
  const rgb=blocks.geometry.attributes.color;
  for(let i=0;i<slots.length;i++){
   const c=palette?.[categories?.[slots[i]]]||buildingColor;
   rgb.setXYZ(i,c.r,c.g,c.b);
  }
  rgb.needsUpdate=true;
 }
 function select(slot,rings=[]){
  drop(selected);drop(intersection);selected=intersection=null;
  const row=shapeBySlot.get(slot);
  if(!row)return;
  const parts=meshFor(row);
  selected=new T.Mesh(mergeGeometries(parts),selection);selected.renderOrder=3;
  parts.forEach(g=>g.dispose());content.add(selected);
  if(rings.length){
   const clips=meshFor({...row,polygons:rings},true);
   intersection=new T.Mesh(mergeGeometries(clips),exposed);intersection.renderOrder=4;
   clips.forEach(g=>g.dispose());content.add(intersection);
  }
 }
 function pick(cameraForRay,p,v=p){
  if(!blocks?.visible||!anchor.visible)return;
  if(cameraForRay)ray.setFromCamera(p,cameraForRay);else ray.set(p,v);
  const hit=ray.intersectObject(blocks,false)[0];
  if(hit)onPick(shapeBySlot.get(slots[hit.face.a]));
 }
 const canvas=renderer.domElement;
 let origin;
 canvas.addEventListener('pointerdown',e=>{origin=[e.clientX,e.clientY];});
 canvas.addEventListener('pointerup',e=>{
  if(!origin||Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>6)return;
  const rect=canvas.getBoundingClientRect();
  pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
  pick(view(),pointer);
 });
 function references(timeline,enabled,bridges){
  drop(lines);lines=new T.Group();content.add(lines);
  const [w,s,e,n]=reference.bbox;
  for(const segment of timeline.segments??[]){
   if(!enabled.includes(segment.river))continue;
   const points=segment.coords??segment.coordinates??segment.path;
   if(!Array.isArray(points))continue;
   const visible=[];
   for(let i=1;i<points.length;i++){
    const p=points[i-1],q=points[i];
    if([p,q].every(([x,y])=>x>=w&&x<=e&&y>=s&&y<=n)){
     for(const [x,y] of [p,q]){
      const [a,b]=meters(x,y);
      visible.push(a,sample(x,y)+3/reference.span,b);
     }
    }
   }
   const g=new T.BufferGeometry();
   g.setAttribute('position',new T.Float32BufferAttribute(visible,3));
   lines.add(new T.LineSegments(g,new T.LineBasicMaterial({color:segment.river==='Pita'?0xa2eff0:0xedbbf0})));
  }
  for(const {name,point:[lon,lat]} of bridges){
   if(lon<w||lon>e||lat<s||lat>n)continue;
   const label=document.createElement('canvas');
   label.width=384;label.height=48;
   const ctx=label.getContext('2d');
   ctx.fillStyle='#263a35';ctx.fillRect(0,0,384,48);
   ctx.font='24px Arial';ctx.fillStyle='#fff3c8';ctx.textAlign='center';ctx.textBaseline='middle';
   ctx.fillText(name,192,24,364);
   const sprite=new T.Sprite(new T.SpriteMaterial({map:new T.CanvasTexture(label),depthTest:false}));
   const [x,z]=meters(lon,lat);
   sprite.position.set(x,sample(lon,lat)+55/reference.span,z);
   sprite.scale.set(.13,.016,1);sprite.renderOrder=3;
   lines.add(sprite);
  }
 }
 return {renderer,scene,camera,anchor,reset,setMode,representation,setQuality,setGrid,renderFlow,setBuildings,tint,select,pick,references,
  frame(fn){spatial=fn;},markerCamera(value){markers=value;},
  showBuildings(value){if(blocks)blocks.visible=value;if(selected)selected.visible=value;if(intersection)intersection.visible=value;},
  showReferences(value){if(lines)lines.visible=value;},
  stats(){return {triangles:renderer.info.render.triangles,span:reference?.span,buildings:shapeBySlot.size};},
  capture(){
   renderer.render(scene,view());
   const video=stage.querySelector('video');
   if(!video)return canvas.toDataURL('image/png');
   const image=document.createElement('canvas');
   image.width=canvas.width;image.height=canvas.height;
   const context=image.getContext('2d');
   context.drawImage(video,0,0,image.width,image.height);
   context.drawImage(canvas,0,0);
   return image.toDataURL('image/png');
  }
 };
}
