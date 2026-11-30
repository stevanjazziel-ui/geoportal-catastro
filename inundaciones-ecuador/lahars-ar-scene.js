import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const brown=[0xffd47b,0xf2964c,0xb9502e].map(c=>new T.Color(c));
const buildingColor=new T.Color(0xd3c7ab);
const selection=new T.MeshBasicMaterial({color:0x50d2cd,wireframe:true,depthTest:false});
const exposed=new T.MeshBasicMaterial({color:0xe7343e,transparent:true,opacity:.8,side:T.DoubleSide,depthWrite:false});

export function makeScene(stage,onPick,onNavigate){
 const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
 renderer.xr.enabled=true;
 renderer.xr.setReferenceSpaceType('local');
 stage.append(renderer.domElement);
 const scene=new T.Scene();
 const camera=new T.PerspectiveCamera(42,1,.00003,10);
 const orbit=new OrbitControls(camera,renderer.domElement);
 orbit.enableDamping=true;
 orbit.zoomToCursor=true;
 orbit.minDistance=.00012;
 orbit.maxPolarAngle=Math.PI*.48;
 const anchor=new T.Group(), model=new T.Group(), content=new T.Group();
 anchor.add(model);model.add(content);scene.add(anchor,new T.HemisphereLight(0xfff8e7,0x665e51,2.05));
 const sun=new T.DirectionalLight(0xffe4c5,2.2);
 sun.position.set(-3,8,5);scene.add(sun);
 const ray=new T.Raycaster(), pointer=new T.Vector2();
 let reference,ground,flow,blocks,selected,intersection,lines;
 let groundTexture,groundColors,shadeColors,roofData,imageCredit='';
 let renderScale=1.3,angle=0,quality=1,adaptive=false,markers,spatial=null,rootMode='3d';
 let shapeBySlot=new Map(),slots;
 const paint={value:1};
 scene.background=new T.Color(0xe6ebe6);

 function resize(){
  if(renderer.xr.isPresenting)return;
  camera.aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio,quality));
  renderer.setSize(stage.clientWidth,stage.clientHeight,false);
 }
 if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(stage);
 else window.addEventListener('resize',resize);
 function drop(node){
  if(!node)return;
  node.removeFromParent();
  if(node===ground){groundTexture?.dispose();groundTexture=null;imageCredit='';}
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
  onNavigate(null);
 }
 reset();
 orbit.addEventListener('end',()=>{
  if(reference&&rootMode==='3d'){
   const target=model.worldToLocal(orbit.target.clone());
   onNavigate(orbit.getDistance()<.22?coordinatesAt(target):null);
  }
 });
 function setQuality(value,automatic){quality=value;adaptive=automatic;resize();}
 const gestureRay=new T.Raycaster(),gestureCoords=new T.Vector2(),inverseAnchor=new T.Matrix4();
 function screenRay(x,y){
  const rect=(rootMode==='xr'?stage.parentElement:stage).getBoundingClientRect();
  gestureCoords.set((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2);
  const current=rootMode==='xr'&&renderer.xr.isPresenting?renderer.xr.getCamera().cameras[0]:view();
  if(!current)return null;
  gestureRay.setFromCamera(gestureCoords,current);
  return gestureRay.ray;
 }
 function gesturePoint(x,y){
  if(!ground||!anchor.visible||!screenRay(x,y))return null;
  ground.updateWorldMatrix(true,false);
  const at=gestureRay.intersectObject(ground,false)[0]?.point;
  if(!at)return null;
  return {local:model.worldToLocal(at.clone()),height:anchor.worldToLocal(at.clone()).y};
 }
 function coordinatesAt(point){
  const {lon0,lat0,kx,kz,span}=reference;
  return [lon0+point.x*span/kx,lat0-point.z*span/kz];
 }
 function resetTransform(){model.position.set(0,0,0);}
 function navigationFocus(focus){
  return model.scale.x>=3?coordinatesAt(focus.local):null;
 }
 function representation(scale,rotation,focus,midpoint){
  model.scale.setScalar(rootMode==='3d'?renderScale:scale);
  model.rotation.y=rotation;
  angle=rotation;
  if(!focus||!midpoint)return;
  const source=screenRay(midpoint.x,midpoint.y);
  if(!source)return;
  anchor.updateWorldMatrix(true,false);
  const local=source.clone().applyMatrix4(inverseAnchor.copy(anchor.matrixWorld).invert());
  const rayHit=local.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-focus.height),new T.Vector3());
  if(!rayHit)return;
  const target=focus.local.clone().multiplyScalar(scale).applyQuaternion(model.quaternion);
  model.position.copy(rayHit).sub(target);
 }
 representation(.45,0);
 function setMode(mode){
  rootMode=mode;
  orbit.enabled=mode==='3d';
  scene.background=mode==='3d'?new T.Color(0xe6ebe6):null;
  model.position.set(0,0,0);
  camera.near=mode==='3d'?.00003:.002;
  camera.far=mode==='3d'?10:350;
  camera.updateProjectionMatrix();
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
  const {side,z,bbox:[w,s,e,n],base,span,step}=reference;
  const gx=T.MathUtils.clamp((lon-w)/(e-w)*(side-1),0,side-1);
  const gy=T.MathUtils.clamp((n-lat)/(n-s)*(side-1),0,side-1);
  const lastStart=Math.floor((side-2)/step);
  const x=Math.min(lastStart,Math.floor(gx/step))*step,y=Math.min(lastStart,Math.floor(gy/step))*step;
  const x1=Math.min(side-1,x+step),y1=Math.min(side-1,y+step);
  const dx=(gx-x)/(x1-x),dy=(gy-y)/(y1-y);
  // Use the same diagonal and posts as the visible relief, including the lower LODs.
  const ne=z[y*side+x1],sw=z[y1*side+x];
  const level=dx+dy<=1?(1-dx-dy)*z[y*side+x]+dx*ne+dy*sw:
   (dx+dy-1)*z[y1*side+x1]+(1-dy)*ne+(1-dx)*sw;
  return (level/10-base)/span;
 }
 function setGrid(terrain,coords,stride){
  [ground,flow,blocks,selected,intersection,lines].forEach(drop);
  shapeBySlot.clear();blocks=selected=intersection=lines=null;
  const [w,s,e,n]=terrain.bbox,lon0=(w+e)/2,lat0=(s+n)/2,phi=T.MathUtils.degToRad(lat0);
  const a=6378137,e2=.00669437999014,p=Math.sqrt(1-e2*Math.sin(phi)**2);
  const kx=(Math.PI/180)*a*Math.cos(phi)/p,kz=(Math.PI/180)*a*(1-e2)/p**3;
  const span=Math.max((e-w)*kx,(n-s)*kz);
  const base=terrain.z.reduce((min,z)=>Math.min(min,z),Infinity)/10;
  const {side,z}=terrain, step=Math.min(stride,side-1);
  reference={...terrain,lon0,lat0,kx,kz,span,base,step};
  const columns=[];
  for(let i=0;i<side-1;i+=step)columns.push(i);
  columns.push(side-1);
  const verts=[],colors=[],indices=[],uv=[];
  const dim=columns.length, shade=new T.Color();
  for(const y of columns)for(const x of columns){
   const xy=meters(T.MathUtils.lerp(w,e,x/(side-1)),T.MathUtils.lerp(n,s,y/(side-1)));
   const h=z[y*side+x]/10;
   verts.push(xy[0],(h-base)/span,xy[1]);
   uv.push(x/(side-1),1-y/(side-1));
   shade.setRGB(.38+.14*T.MathUtils.clamp((h-2300)/3400,0,1),.43+.08*T.MathUtils.clamp((h-2300)/3400,0,1),.31);
   colors.push(shade.r,shade.g,shade.b);
  }
  for(let y=0;y<dim-1;y++)for(let x=0;x<dim-1;x++){
   const j=y*dim+x;
   indices.push(j,j+dim,j+1,j+1,j+dim,j+dim+1);
  }
  const relief=new T.BufferGeometry();
  relief.setAttribute('position',new T.Float32BufferAttribute(verts,3));
  groundColors=Float32Array.from(colors);
  relief.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  relief.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  relief.setIndex(indices);relief.computeVertexNormals();
  const normals=relief.attributes.normal, sunDir=new T.Vector3(-.34,.88,.32).normalize();
  shadeColors=new Float32Array(colors.length);
  for(let i=0;i<normals.count;i++){
   const shade=.75+.24*Math.max(0,normals.getX(i)*sunDir.x+normals.getY(i)*sunDir.y+normals.getZ(i)*sunDir.z);
   shadeColors.fill(shade,i*3,i*3+3);
  }
  ground=new T.Mesh(relief,new T.MeshLambertMaterial({vertexColors:true}));
  content.add(ground);

  const count=coords.length/8,positions=new Float32Array(count*15),rgb=new Float32Array(positions.length);
  const bankEdges=new Uint8Array(count*20),cellUV=new Uint8Array(count*10);
  const localUV=[0,0,255,0,255,255,0,255,128,128];
  const heights=new Float32Array(count*5),lookup=new Uint32Array(count*4),vertexKeys=new Map();
  const sides=new Int32Array(count*4).fill(-1), edgeKeys=new Map();
  for(let i=0;i<count;i++){
   cellUV.set(localUV,i*10);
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
  mesh.setAttribute('cellUV',new T.BufferAttribute(cellUV,2,true));
  mesh.setAttribute('bankEdges',new T.BufferAttribute(bankEdges,4,true).setUsage(T.DynamicDrawUsage));
  mesh.setIndex(new T.BufferAttribute(edges,1).setUsage(T.DynamicDrawUsage));
  mesh.setDrawRange(0,0);
  const mud=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,transparent:true,depthWrite:false,
   polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
  const phase={value:0};
  mud.onBeforeCompile=shader=>{
   shader.uniforms.mudPhase=phase;shader.uniforms.mudScale={value:span};
   shader.vertexShader='attribute vec2 cellUV; attribute vec4 bankEdges; varying vec2 vSediment, vCell; varying vec4 vBanks; uniform float mudScale;\n'+
    shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvSediment=position.xz*mudScale;vCell=cellUV;vBanks=bankEdges;');
   shader.fragmentShader=[
    'varying vec2 vSediment, vCell; varying vec4 vBanks; uniform float mudPhase;',
    'float sedimentNoise(vec2 p){',
    ' vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);',
    ' vec4 h=fract(sin(dot(i,vec2(1.0,57.0))+vec4(0.0,1.0,57.0,58.0))*43758.5453);',
    ' return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);',
    '}',
    shader.fragmentShader.replace('#include <color_fragment>',[
     '#include <color_fragment>',
     'vec2 streak=vec2(vSediment.x*.035+.02*vSediment.y,vSediment.y*.24-.08*vSediment.x);',
     'float sharp=1.0-smoothstep(1.0,4.0,length(fwidth(streak)));',
     'float relief=sedimentNoise(vSediment*.055)-.5;',
     'float ridges=sedimentNoise(streak+vec2(mudPhase*.15,0.0))-.5;',
     'diffuseColor.rgb*=1.0+relief*.31+ridges*.24*sharp;',
     'vec4 edgeDistance=vec4(vCell.y,1.0-vCell.x,1.0-vCell.y,vCell.x);',
     'vec4 edgeFade=mix(vec4(1.0),smoothstep(vec4(0.0),vec4(.13),edgeDistance),vBanks);',
     'diffuseColor.a*=edgeFade.x*edgeFade.y*edgeFade.z*edgeFade.w;'
    ].join('\n'))
   ].join('\n');
  };
  flow=new T.Mesh(mesh,mud);
  flow.frustumCulled=false;flow.renderOrder=1;content.add(flow);
  flow.userData={count,positions,rgb,edges,heights,lookup,sides,phase,bankEdges,
   sum:new Float32Array(vertexKeys.size),totals:new Uint8Array(vertexKeys.size),bank:new Uint8Array(vertexKeys.size),
   colorSum:new Float32Array(vertexKeys.size*3)};
 }
 function renderFlow(values,f,opacity){
  if(!flow)return;
  const {count,positions,rgb,edges,heights,lookup,sides,sum,totals,bank,bankEdges,colorSum}=flow.userData;
  sum.fill(0);totals.fill(0);bank.fill(0);colorSum.fill(0);
  const start=f*2*count;
  for(let i=0;i<count;i++){
   const depth=values[start+i];
   if(depth<5)continue;
   const vertical=values[start+count+i],j=i*4,color=brown[depth<50?0:depth<200?1:2];
   for(let e=0;e<4;e++){
    const v=lookup[j+e],neighbor=sides[j+e];
    sum[v]+=vertical;totals[v]++;
    colorSum[v*3]+=color.r;colorSum[v*3+1]+=color.g;colorSum[v*3+2]+=color.b;
    const dry=neighbor<0||values[start+neighbor]<5;
    for(let k=0;k<5;k++)bankEdges[(i*5+k)*4+e]=dry?255:0;
    if(dry){bank[v]=1;bank[lookup[j+(e+1)%4]]=1;}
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
    if(k===4){rgb[at]=color.r;rgb[at+1]=color.g;rgb[at+2]=color.b;}
    else{
     const divisor=totals[v],from=v*3;
     rgb[at]=colorSum[from]/divisor;rgb[at+1]=colorSum[from+1]/divisor;rgb[at+2]=colorSum[from+2]/divisor;
    }
   }
   for(let e=0;e<4;e++){edges[N++]=j+e;edges[N++]=j+(e+1)%4;edges[N++]=j+4;}
  }
  flow.geometry.setDrawRange(0,N);
  flow.geometry.attributes.position.needsUpdate=true;
  flow.geometry.attributes.color.needsUpdate=true;
  flow.geometry.attributes.bankEdges.needsUpdate=true;
  flow.geometry.index.needsUpdate=true;
  flow.material.opacity=opacity;
  flow.userData.phase.value=f*.38;
 }
 function setImagery(value){
  groundTexture?.dispose();
  groundTexture=value?.texture??null;imageCredit=value?.credits??'';
  if(!ground)return;
  ground.material.dispose();
  ground.material=groundTexture?new T.MeshBasicMaterial({vertexColors:true,map:groundTexture}):new T.MeshLambertMaterial({vertexColors:true});
  ground.geometry.attributes.color.array.set(groundTexture?shadeColors:groundColors);
  ground.geometry.attributes.color.needsUpdate=true;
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
 function setBuildings(rows,limit,preferred,focus){
  paint.value=1;
  drop(blocks);drop(selected);drop(intersection);
  blocks=selected=intersection=null;shapeBySlot=new Map();
  const parts=[],slotIDs=[];
  // Largest footprints stay visible when the mobile quality budget is lower.
  function footprintArea(row){
   const ring=row.polygons[0][0];
   return Math.abs(ring.reduce((a,[x,y],i)=>a+(x-row.lon)*(ring[(i+1)%ring.length][1]-row.lat)-(y-row.lat)*(ring[(i+1)%ring.length][0]-row.lon),0));
  }
  const visible=rows.map(row=>({
   row,area:footprintArea(row),
   distance:focus?(row.lon-focus[0])**2+(row.lat-focus[1])**2:0
  })).sort((a,b)=>Number(b.row.id===preferred)-Number(a.row.id===preferred)||a.distance-b.distance||b.area-a.area).slice(0,limit);
  for(const {row} of visible){
   const pieces=meshFor(row);
   if(!pieces.length)continue;
   shapeBySlot.set(row.slot,row);
   for(const geometry of pieces){
    const n=geometry.getAttribute('position').count;
    const rgb=new Float32Array(n*3),roofUV=new Float32Array(n*2),finish=new Float32Array(n*4);
    const norm=geometry.getAttribute('normal'),pos=geometry.getAttribute('position');
    const roofColor=row.roof?new T.Color().setRGB(row.roof[0]/255,row.roof[1]/255,row.roof[2]/255,T.SRGBColorSpace):buildingColor;
    const floors=Number.isFinite(row.floorCount)&&row.floorCount>0?row.floorCount:0;
    const floorHeight=floors?row.height/floors:3;
    const localBase=sample(row.lon,row.lat);
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(const polygon of row.polygons)for(const [x,y] of polygon[0]){
     const [a,b]=meters(x,y);
     minX=Math.min(minX,a);maxX=Math.max(maxX,a);minZ=Math.min(minZ,b);maxZ=Math.max(maxZ,b);
    }
    geometry.deleteAttribute('uv');
    for(let i=0;i<n;i++){
     const top=norm.getY(i)>.6, x=pos.getX(i),z=pos.getZ(i);
     const c=top?roofColor:buildingColor;
     rgb.set([c.r,c.g,c.b],i*3);slotIDs.push(row.slot);
     roofUV[i*2]=(x-minX)/Math.max(.000001,maxX-minX);
     roofUV[i*2+1]=(z-minZ)/Math.max(.000001,maxZ-minZ);
     finish.set([(x*Math.abs(norm.getZ(i))+z*Math.abs(norm.getX(i)))*reference.span/2.7,
      (pos.getY(i)-localBase)*reference.span/floorHeight,top?1:0,floors?1:0],i*4);
    }
    geometry.setAttribute('roofUV',new T.BufferAttribute(roofUV,2));
    geometry.setAttribute('finish',new T.BufferAttribute(finish,4));
    geometry.setAttribute('color',new T.BufferAttribute(rgb,3));parts.push(geometry);
   }
  }
  if(parts.length){
   const geo=mergeGeometries(parts);
   parts.forEach(g=>g.dispose());
   slots=Uint32Array.from(slotIDs);
   geo.setAttribute('baseColor',geo.attributes.color.clone());
   blocks=new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true}));
   content.add(blocks);
   setRoofAtlas(roofData);

  }
 }
 function setRoofAtlas(atlas){
  roofData=atlas;
  if(!blocks)return;
  const g=blocks.geometry, original=g.getAttribute('roofUV'), raw=new Float32Array(slots.length*2), enabled=new Float32Array(slots.length);
  let slot=-1,region;
  if(atlas)for(let i=0;i<slots.length;i++){
   if(slots[i]!==slot){slot=slots[i];region=atlas.index(slot);}
   if(!region)continue;
   raw[i*2]=(region[0]+original.getX(i)*(region[2]-1)+.5)/atlas.width;
   raw[i*2+1]=(region[1]+original.getY(i)*(region[2]-1)+.5)/atlas.height;
   enabled[i]=1;
  }
  g.setAttribute('aerialUV',new T.BufferAttribute(raw,2));
  g.setAttribute('aerialValid',new T.BufferAttribute(enabled,1));
  const material=blocks.material;
  material.customProgramCacheKey=()=>atlas?'facade-atlas':'facade-color';
  material.onBeforeCompile=shader=>{
   shader.uniforms.paint=paint;
   if(atlas)shader.uniforms.roofPhoto={value:atlas.texture};
   shader.vertexShader='attribute vec4 finish; attribute vec2 aerialUV; attribute float aerialValid; varying vec4 vFinish; varying vec3 vAerial;\n'+
    shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvFinish=finish;vAerial=vec3(aerialUV,aerialValid);');
   shader.fragmentShader='uniform float paint; varying vec4 vFinish; varying vec3 vAerial;\n'+(atlas?'uniform sampler2D roofPhoto;\n':'')+
    shader.fragmentShader.replace('#include <color_fragment>',[
     '#include <color_fragment>',
     'if(paint>.5){',
     atlas?'if(vFinish.z>.5&&vAerial.z>.5){diffuseColor.rgb=texture2D(roofPhoto,vAerial.xy).rgb;}':'',
     'if(vFinish.z<.5&&vFinish.w>.5){',
     'vec2 windowUv=fract(vFinish.xy);',
     'float pane=smoothstep(.15,.19,windowUv.x)*(1.0-smoothstep(.78,.82,windowUv.x))*smoothstep(.28,.34,windowUv.y)*(1.0-smoothstep(.73,.78,windowUv.y));',
     'float distant=smoothstep(.12,.45,length(fwidth(vFinish.xy)));',
     'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.07,.11,.12),pane*(1.0-distant)*.8);',
     '}', '}'
    ].join('\n'));
  };
  material.needsUpdate=true;
 }
 function tint(categories,colors){
  if(!blocks)return;
  const palette=colors?.map(c=>new T.Color(c));
  const {color:rgb,baseColor}=blocks.geometry.attributes;
  paint.value=categories?0:1;
  for(let i=0;i<slots.length;i++){
   const c=palette?.[categories?.[slots[i]]];
   if(c)rgb.setXYZ(i,c.r,c.g,c.b);
   else rgb.setXYZ(i,baseColor.getX(i),baseColor.getY(i),baseColor.getZ(i));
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
 return {renderer,scene,camera,anchor,reset,setMode,representation,setQuality,setGrid,renderFlow,setBuildings,setImagery,setRoofAtlas,tint,select,pick,references,
  frame(fn){spatial=fn;},markerCamera(value){markers=value;},
  showBuildings(value){if(blocks)blocks.visible=value;if(selected)selected.visible=value;if(intersection)intersection.visible=value;},
  gesturePoint,navigationFocus,resetTransform,
  showReferences(value){if(lines)lines.visible=value;},
  stats(){return {triangles:renderer.info.render.triangles,span:reference?.span,buildings:shapeBySlot.size};},
  quickLookSnapshot(){
   const buildings=blocks?.visible?{geometry:blocks.geometry,slots,atlas:roofData?.texture.image}:null;
   return {terrain:ground.geometry,flow,reference,buildings};
  },
  capture(){
   renderer.render(scene,view());
   const video=stage.querySelector('video');
   if(!video&&!imageCredit)return canvas.toDataURL('image/png');
   const image=document.createElement('canvas');
   image.width=canvas.width;image.height=canvas.height;
   const context=image.getContext('2d');
   if(video)context.drawImage(video,0,0,image.width,image.height);
   context.drawImage(canvas,0,0);
   if(imageCredit){
    context.font='12px system-ui';
    const width=context.measureText(imageCredit).width+14;
    context.fillStyle='#fff';context.fillRect(image.width-width,image.height-22,width,22);
    context.fillStyle='#263a35';context.fillText(imageCredit,image.width-width+7,image.height-7);
   }
   return image.toDataURL('image/png');
  }
 };
}
