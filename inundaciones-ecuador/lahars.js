'use strict';
(async()=>{
 const $=id=>document.getElementById(id),root='data/sangolqui-lahars/';
 let C;
 const params=new URLSearchParams(location.search);
 const joint=params.get('vista')==='conjunta';
 const archive=!joint&&params.get('escenario')==='espe';
 const focusPita=!joint&&!archive&&params.get('rio')==='pita';
 const campusCenter=[-78.445069,-.315230];
 let meta,viewer,corners,terrain,regional,current,data,maxima,verticalMaxima,secondary,combinedGrid,frame=0,timer,waterMesh,buildingMesh,hydrologyLoad;
 let urbanFocus;
 let osmBuildings,supplementalBuildings,portraitBuilding,windowDetail;
 let exposure,population,graphicSettings, pickedFlowCell=-1, flowGauge, pickedFlowLocation;
 let coverageLayer, reliefLayer, shadowLayer, referenceLayer, visualGrid, lidarReferences;
 let materialDetail,materialRequest,depositLayer,depositFrame=-1;
 const depositColors=[[190,163,118,162],[164,124,86,182],[134,93,67,205]];
 let coverageUnavailable=false, guided=false, activeView=-1;
 const riverViews=[
  {name:'Pita',button:'pita',reference:'pitaReference',color:'#9ae8ec',entities:[]},
  {name:'Santa Clara',button:'santaClara',reference:'santaReference',color:'#e2bbff',entities:[]},
 ];
 const flowColors=[[255,212,123,240],[242,150,76,245],[185,80,46,250]];
 const cellCoordinates=[[0,0],[1,0],[1,1],[0,1]];
 const guideViews=archive?[
  {minute:0,name:'Cotopaxi',lon:-78.429,lat:-.566,range:23700,pitch:-55},
  {minute:50,name:'La Caldera',lon:-78.4225,lat:-.446,range:8000,pitch:-54},
  {minute:69,name:'Valle de Santa Clara',lon:-78.418,lat:-.371,range:6500,pitch:-52},
  {minute:86,name:'Sangolquí y ESPE',lon:-78.4415,lat:-.326,range:5500,pitch:-54},
 ]:[
  {minute:0,name:'Cotopaxi',lon:-78.43,lat:-.586,range:25500,pitch:-56},
  {minute:48,name:'La Caldera',lon:-78.417,lat:-.420,range:15700,pitch:-62},
  {minute:75,name:'Sangolquí y San Rafael',lon:-78.426,lat:-.347,range:14400,pitch:-62},
  ...(joint?[{minute:120,name:'Río San Pedro',lon:-78.451,lat:-.276,range:12400,pitch:-66}]:[]),
 ];
 const fmt=(v,n=2)=>Number(v).toLocaleString('es-EC',{maximumFractionDigits:n});
 function orderSurfaceLayers(){
  for(const layer of [reliefLayer,shadowLayer]){
   if(layer)viewer.imageryLayers.raiseToTop(layer);
  }
  lidarReferences?.raiseRelief();
  for(const layer of [referenceLayer,depositLayer,coverageLayer]){
   if(layer)viewer.imageryLayers.raiseToTop(layer);
  }
 }
 const profiles={
  low:{scale:.78,msaa:1,error:3.5,cache:90,buildings:20},
  medium:{scale:1,msaa:2,error:2.5,cache:145,buildings:14},
  high:{scale:1.16,msaa:4,error:1.8,cache:195,buildings:10},
  ultra:{scale:1.33,msaa:4,error:1.35,cache:250,buildings:7}
 };
 function applyGraphics(){
  const select=$('graphicProfile');
  const chosen=select.value==='auto'?(matchMedia('(pointer:coarse)').matches||(navigator.deviceMemory??8)<6?'low':'high'):select.value;
  graphicSettings=profiles[chosen];
  const scene=viewer.scene;
  viewer.resolutionScale=graphicSettings.scale;
  scene.msaaSamples=graphicSettings.msaa;
  scene.postProcessStages.fxaa.enabled=chosen!=='low';
  scene.globe.maximumScreenSpaceError=graphicSettings.error;
  scene.globe.tileCacheSize=graphicSettings.cache;
  // Limit the cost of contact shadows to the explicit Ultra setting.
  const ao=scene.postProcessStages.ambientOcclusion;
  if(ao && C.PostProcessStageLibrary.isAmbientOcclusionSupported?.(scene)){
   ao.enabled=chosen==='ultra';
   ao.uniforms.intensity=1.25;
   ao.uniforms.bias=.16;
   ao.uniforms.lengthCap=8;
   ao.uniforms.stepSize=1.25;
  }
  if(osmBuildings)osmBuildings.maximumScreenSpaceError=graphicSettings.buildings;
  if(data&&graphicSettings.scale>1)void loadMaterialDetail();
  try{localStorage.setItem('laharGrafica',select.value);}catch{}
  scene.requestRender();
 }
 function gradeImagery(layer){
  layer.saturation=.99;
  layer.contrast=1.055;
  layer.brightness=1.025;
  layer.gamma=1.015;
 }
 function addVisualSurface({canvas,bbox}){
  const provider=LaharVisual.canvasProvider(C,canvas,C.Rectangle.fromDegrees(...bbox));
  return viewer.imageryLayers.addImageryProvider(provider);
 }
 function queueBuildingShadows(footprints){
  if(!footprints.length)return;
  function display(canvas,bbox){
   if(viewer.isDestroyed()){
    canvas.close?.();
    return;
   }
   shadowLayer=addVisualSurface({canvas,bbox});
   orderSurfaceLayers();
   updateBuildingVisibility();
  }
  function fallback(){
   setTimeout(()=>{
    const surface=LaharVisual.buildingShadows(footprints,1024);
    if(surface)display(surface.canvas,surface.bbox);
   },2000);
  }
  if(typeof OffscreenCanvas==='undefined'){fallback();return;}
  let worker;
  try{
   worker=new Worker('lahars-shadows-worker.js?v=1');
   worker.onmessage=({data:{image,bbox}})=>{
    worker.terminate();
    display(image,bbox);
   };
   worker.onerror=()=>{
    worker.terminate();
    fallback();
   };
   worker.postMessage(footprints);
  }catch(_){
   worker?.terminate();
   fallback();
  }
 }
 function stop(){
  clearInterval(timer);
  timer=null;
  guided=false;
  activeView=-1;
  $('play').textContent='▶';
  $('play').setAttribute('aria-label','Reproducir simulación');
  $('follow').textContent='Seguir el lahar';
  $('follow').setAttribute('aria-pressed','false');
 }
 function error(e){stop();$('loading').hidden=false;$('loading').textContent='No se pudo cargar el visor: '+e.message;}
 async function compressed(asset,Type){
  const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const url=(!local&&asset.url)||asset.path||root+asset.file,suffix=asset.sha256?'?sha='+asset.sha256.slice(0,16):'';
  const rawRoot='https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/';
  const mirror='https://cdn.jsdelivr.net/gh/stevanjazziel-ui/geoportal-catastro@main/';
  async function read(location){
   const response=await fetch(location+suffix,{signal:AbortSignal.timeout(asset.timeout??50000)});
   if(!response.ok)throw Error('No se pudo descargar '+asset.file+' (HTTP '+response.status+')');
   const bytes=await response.arrayBuffer();
   if(asset.sha256){
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const hex=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    if(hex!==asset.sha256)throw Error('Descarga incompleta o diferente a la publicada');
   }
   return bytes;
  }
  let bytes;
  try{bytes=await read(url);}
  catch(error){
   if(!asset.sha256||!url.startsWith(rawRoot))throw error;
   bytes=await read(mirror+url.slice(rawRoot.length));
  }
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(stream).arrayBuffer();return Type?new Type(buffer):JSON.parse(new TextDecoder().decode(buffer));
 }
 function decodeFrames(encoded,n,frames){
  if(encoded.length!==n*5*frames)throw Error('Número de resultados incorrecto');
  // Only depth and vertical depth are drawn here; the exposure worker has its own verified series.
  const drawn=new Int32Array(frames*2*n);
  for(let t=0;t<frames;t++){
   for(const [target,source] of [[0,0],[1,4]]){
    const at=(t*2+target)*n,read=(t*5+source)*n;
    for(let i=0;i<n;i++)drawn[at+i]=encoded[read+i]+(t?drawn[at-2*n+i]:0);
   }
  }
  return drawn;
 }
 async function readRun(manifest){
  const setup=manifest.cases[0],n=manifest.cell_count;
  const [encoded,peak]=await Promise.all([compressed(setup,Int32Array),compressed(setup.max_asset,Float32Array)]);
  if(peak.length!==3*n)throw Error('Máximos incompletos');
  const data=decodeFrames(encoded,n,setup.frame_count);
  const verticalMaxima=new Int32Array(n);
  for(let t=0;t<setup.frame_count;t++){
   const offset=(t*2+1)*n;
   for(let i=0;i<n;i++)verticalMaxima[i]=Math.max(verticalMaxima[i],data[offset+i]);
  }
  return {data,maxima:peak,verticalMaxima,n};
 }
 async function readSecondary(){
  const response=await fetch(root+'manifest-cop30.json',{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('No se encontró la corrida de Santa Clara');
  const other=await response.json(),setup=other.cases[0];
  if(meta.times_s.length!==other.times_s.length||meta.times_s.some((time,i)=>time!==other.times_s[i]))
   throw Error('Los relojes de las corridas difieren');
  const [cells,run]=await Promise.all([compressed(other.geometry,Float32Array),readRun(other)]);
  if(cells.length!==run.n*12)throw Error('Geometría incompleta de Santa Clara');
  return {...run,corners:cells,proof:{depth:setup.sha256,peak:setup.max_asset.sha256,geometry:other.geometry.sha256}};
 }
 function sampleTerrain(a,m,lon,lat){const [w,s,e,n]=m.bbox;if(lon<w||lon>e||lat<s||lat>n)return null;const x=Math.max(0,Math.min(m.cols-1,(lon-w)/(e-w)*(m.posts?m.cols-1:m.cols)-(m.posts?0:.5))),y=Math.max(0,Math.min(m.rows-1,(n-lat)/(n-s)*(m.posts?m.rows-1:m.rows)-(m.posts?0:.5))),ix=Math.min(m.cols-2,Math.floor(x)),iy=Math.min(m.rows-2,Math.floor(y)),fx=x-ix,fy=y-iy;const z=(r,c)=>a[r*m.cols+c]*m.scale;return (z(iy,ix)*(1-fx)+z(iy,ix+1)*fx)*(1-fy)+(z(iy+1,ix)*(1-fx)+z(iy+1,ix+1)*fx)*fy;}
 function elevation(lon,lat){const bg=sampleTerrain(regional,meta.regional,lon,lat)??0,fine=sampleTerrain(terrain,meta.terrain,lon,lat);if(fine===null)return bg;const [w,s,e,n]=meta.terrain.bbox,margin=Math.min(lon-w,e-lon,lat-s,n-lat)*111000,blend=Math.min(1,Math.max(0,margin/500));return bg*(1-blend)+fine*blend;}
 function city(){const municipal=meta?.adaptation?.terrain?.model_file==='municipal_hybrid_30m.tif',lon=municipal?-78.435:-78.447,lat=municipal?-.344:-.333;viewer.camera.flyToBoundingSphere(new C.BoundingSphere(C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat)),municipal?2100:1500),{offset:new C.HeadingPitchRange(0,C.Math.toRadians(-50),municipal?9000:5500)});}
 function espe(){
  const [lon,lat]=campusCenter;
  viewer.camera.flyToBoundingSphere(new C.BoundingSphere(C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat)),850),
   {offset:new C.HeadingPitchRange(C.Math.toRadians(346),C.Math.toRadians(-66),2750),duration:1.15});
 }
 async function showCampus(){
  const result=await fetch(root+'espe-comparison.json');
  if(!result.ok)throw Error('Sin datos del campus');
  const {campus,cases}=await result.json();
  viewer.entities.add({name:'Perímetro referencial ESPE · OpenStreetMap',polyline:{
   positions:C.Cartesian3.fromDegreesArray(campus.perimeter.flat()),clampToGround:true,width:3,
   classificationType:C.ClassificationType.TERRAIN,
   material:new C.PolylineOutlineMaterialProperty({color:C.Color.WHITE,outlineColor:C.Color.fromCssColorString('#202a36'),outlineWidth:1}),
  }});
  const contacts=joint?['reference-mdt30','reference-cop30']:[current.id];
  const contactVisible=new C.CallbackProperty(()=>!windowDetail||
   C.Cartesian3.distanceSquared(viewer.camera.positionWC,windowDetail.aim)>34*34,false);
  for(const id of contacts){
   const contact=cases[id]?.campus_first_5cm;
   if(!contact)continue;
   const text_minutes=Math.floor(contact.seconds/60)+':'+String(contact.seconds%60).padStart(2,'0');
   const santa=id==='reference-cop30';
   const side=santa?'junto a Santa Clara':'en el extremo cercano al Pita';
   if(!joint)$('espeStatus').textContent='Primer flujo detectado '+side+', al minuto '+text_minutes+' del escenario.';
   viewer.entities.add({name:'Primer contacto calculado en el perímetro ESPE',
    position:C.Cartesian3.fromDegrees(contact.lon,contact.lat,elevation(contact.lon,contact.lat)+7),
    point:{show:contactVisible,pixelSize:8,color:C.Color.WHITE,outlineColor:C.Color.fromCssColorString('#203239'),outlineWidth:2,disableDepthTestDistance:Infinity},
    label:{show:contactVisible,text:(joint?(santa?'Santa Clara · ':'Pita · '):'Primer contacto ESPE · ')+text_minutes,font:'bold 14px Arial',showBackground:true,
     backgroundColor:C.Color.BLACK.withAlpha(.75),pixelOffset:new C.Cartesian2(0,-19),disableDepthTestDistance:Infinity,
     distanceDisplayCondition:new C.DistanceDisplayCondition(0,7500)}});
   const downstream=cases[id].segments.sanpedro5?.samples.findLast(sample=>sample[3]>=0);
   if(downstream){
    const [,lon,lat]=downstream;
    const color=C.Color.fromCssColorString(santa?riverViews[1].color:riverViews[0].color);
    viewer.entities.add({name:'Alcance en el San Pedro durante 150 minutos',show:$('maximum').checked,
     position:C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat)+8),
     point:{pixelSize:8,color,outlineColor:C.Color.WHITE,outlineWidth:1.5,disableDepthTestDistance:Infinity},
     label:{text:santa?'Límite de la corrida inicial':'Límite de la corrida municipal',
      font:'bold 13px Arial',showBackground:true,backgroundColor:C.Color.BLACK.withAlpha(.72),
      pixelOffset:new C.Cartesian2(0,-16),disableDepthTestDistance:Infinity,
      distanceDisplayCondition:new C.DistanceDisplayCondition(0,24000)}});
   }
  }
  viewer.cesiumWidget.creditDisplay.addStaticCredit(new C.Credit('Perímetro ESPE © OpenStreetMap contributors · ODbL',true));
  viewer.scene.requestRender();
 }
 function flyOver(bounds, duration=1.4){
  viewer.camera.flyTo({destination:C.Rectangle.fromDegrees(...bounds),duration});
 }
 function showCoverage(){
  if(!data)return;
  stop();
  $('flow').checked=true;
  $('maximum').checked=true;
  update();
 }
 async function addRiverReferences(){
  const response=await fetch('data/lahar-study-times/timeline.json');
  if(!response.ok)throw Error('No respondieron los trazados de los ríos');
  const {segments}=await response.json();
  for(const river of riverViews){
   const reaches=segments.filter(segment=>segment.river===river.name);
   if(!reaches.length)continue;
   const reference=$(river.reference);
   const material=new C.PolylineDashMaterialProperty({color:C.Color.fromCssColorString(river.color),dashLength:15});
   for(const {coordinates} of reaches){
    river.entities.push(viewer.entities.add({
     name:`Río ${river.name} · cauce de referencia`,show:reference.checked,
     polyline:{positions:C.Cartesian3.fromDegreesArray(coordinates.flat()),width:2.5,clampToGround:true,
      classificationType:C.ClassificationType.TERRAIN,material},
    }));
   }
   const coordinates=reaches.flatMap(segment=>segment.coordinates);
   const lon=coordinates.map(point=>point[0]);
   const lat=coordinates.map(point=>point[1]);
   const latPadding=Math.max(.025,(Math.max(...lat)-Math.min(...lat))*.19);
   const bounds=[Math.min(...lon)-.028,Math.min(...lat)-latPadding,Math.max(...lon)+.028,Math.max(...lat)+latPadding];
   const focus=()=>{
    reference.checked=true;
    reference.onchange();
    showCoverage();
    flyOver(bounds);
   };
   $(river.button).onclick=focus;
   reference.onchange=()=>{
    for(const entity of river.entities)entity.show=reference.checked;
    viewer.scene.requestRender();
   };
   reference.disabled=false;
   $(river.button).disabled=false;
   if(focusPita&&river.name==='Pita'&&!params.has('edificio'))focus();
  }
  viewer.cesiumWidget.creditDisplay.addStaticCredit(new C.Credit('Cauces © OpenStreetMap contributors · ODbL',true));
  viewer.scene.requestRender();
 }
 function placeLabels(){
  const places=[
   ['Volcán Cotopaxi',-78.437,-.681],
   ['La Caldera',-78.42255,-.45633],
   ['Sangolquí',-78.4425,-.3315],
   ['San Rafael',-78.447,-.306],
  ];
  for(const [text,lon,lat] of places){
   viewer.entities.add({
    position:C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat)+8),
    point:{pixelSize:5,color:C.Color.WHITE,outlineColor:C.Color.BLACK,outlineWidth:1,disableDepthTestDistance:Infinity},
    label:{text,font:'bold 14px Arial',showBackground:true,backgroundColor:C.Color.BLACK.withAlpha(.72),
     pixelOffset:new C.Cartesian2(0,-17),disableDepthTestDistance:Infinity},
   });
  }
 }
 function caldera(){const p=meta.adaptation?.view_targets?.caldera||[-78.4229,-.4563];viewer.camera.flyToBoundingSphere(new C.BoundingSphere(C.Cartesian3.fromDegrees(p[0],p[1],elevation(p[0],p[1])),900),{offset:new C.HeadingPitchRange(0,C.Math.toRadians(-42),4200)});}
 function route(){
  const [west,south,east,north]=flowBounds();
  flyOver([west-.025,south-.025,east+.025,north+.045]);
 }
 function sanPedro(){
  showCoverage();
  flyOver([-78.491,-.315,-78.414,-.225]);
 }
 function guideCamera(view,duration=1.4){
  const {lon,lat,range,pitch}=guideViews[view];
  const center=C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat));
  // Cesium's vertical field of view is limited by width in portrait layout.
  const map=viewer.scene.canvas;
  const portraitScale=Math.max(1,Math.min(1.18,map.clientHeight/map.clientWidth));
  viewer.camera.flyToBoundingSphere(new C.BoundingSphere(center,1200),{
   offset:new C.HeadingPitchRange(0,C.Math.toRadians(pitch),range*portraitScale),duration,
  });
 }
 function followCamera(){
  const minutes=meta.times_s[frame]/60;
  const view=guideViews.findLastIndex(stage=>minutes>=stage.minute);
  if(view!==activeView){
   activeView=view;
   guideCamera(view);
  }
  $('timeLabel').textContent+=` · ${guideViews[view].name}`;
 }
 function play(useGuide){
  const last=meta.times_s.length-1;
  guided=useGuide;
  if(guided||$('maximum').checked||frame===last)frame=0;
  $('maximum').checked=false;
  if(guided)$('flow').checked=true;
  $('play').textContent='Ⅱ';
  $('play').setAttribute('aria-label','Pausar simulación');
  if(guided){
   $('follow').textContent='Pausar recorrido';
   $('follow').setAttribute('aria-pressed','true');
  }
  update();
  timer=setInterval(()=>{
   frame++;
   update();
   if(frame===last)stop();
  },guided?850:1100);
 }
 function depthClass(cm){return cm<50?0:cm<200?1:2;}
 function alignGrids(){
  const archived=new Map();
  const key=(cells,offset)=>`${cells[offset]},${cells[offset+1]}`;
  for(let i=0;i<secondary.n;i++)archived.set(key(secondary.corners,i*12),i);
  const matched=new Int32Array(meta.cell_count).fill(-1);
  for(let i=0;i<meta.cell_count;i++){
   const first=i*12, id=key(corners,first), other=archived.get(id);
   if(other===undefined)continue;
   for(let offset=0;offset<12;offset+=3){
    if(corners[first+offset]!==secondary.corners[other*12+offset]||
       corners[first+offset+1]!==secondary.corners[other*12+offset+1])throw Error('Las cuadrículas de los escenarios difieren');
   }
   matched[i]=other;
   archived.delete(id);
  }
  const cells=new Float32Array(corners.length+12*archived.size);
  cells.set(corners);
  let offset=corners.length;
  for(const id of archived.values()){
   cells.set(secondary.corners.subarray(id*12,id*12+12),offset);
   offset+=12;
  }
  return {cells,matched,remaining:Int32Array.from(archived.values())};
 }
 function depths(all){
  const offset=frame*2*meta.cell_count;
  const primary=all?maxima:data.subarray(offset,offset+meta.cell_count);
  if(!joint)return primary;
  const archivedOffset=frame*2*secondary.n;
  const other=all?secondary.maxima:secondary.data.subarray(archivedOffset,archivedOffset+secondary.n);
  const values=new Float32Array(meta.cell_count+combinedGrid.remaining.length);
  values.set(primary.subarray(0,meta.cell_count));
  combinedGrid.matched.forEach((id,i)=>{if(id>=0)values[i]=Math.max(values[i],other[id]);});
  combinedGrid.remaining.forEach((id,i)=>{values[meta.cell_count+i]=other[id];});
  return values;
 }
 function flowCellState(index,all){
  if(!data)return null;
  const n=meta.cell_count, offset=frame*2*n;
  const local=index<n?index:-1;
  const other=joint?(index<n?combinedGrid.matched[index]:combinedGrid.remaining[index-n]):-1;
  const remoteOffset=joint?frame*2*secondary.n:0;
  const left=local<0?0:all?maxima[local]:data[offset+local];
  const right=other<0?0:all?secondary.maxima[other]:secondary.data[remoteOffset+other];
  const useOther=right>left;
  const depth=useOther?right:left;
  const vertical=useOther?(all?secondary.verticalMaxima[other]:secondary.data[remoteOffset+secondary.n+other]):
   local<0?0:(all?verticalMaxima[local]:data[offset+n+local]);
  return {depth,vertical,useOther,color:flowColors[depthClass(depth)]};
 }
 function flowCellAt(lon,lat){
  const cells=combinedGrid?.cells||corners;
  for(let i=0;i<cells.length;i+=12){
   let inside=false;
   for(let j=0,k=9;j<12;k=j,j+=3){
    const a=i+j,b=i+k;
    if((cells[a+1]>lat)!==(cells[b+1]>lat)&&
       lon<cells[a]+(cells[b]-cells[a])*(lat-cells[a+1])/(cells[b+1]-cells[a+1]))inside=!inside;
   }
   if(inside)return i/12;
  }
  return -1;
 }
 function updateFlowReading(){
  if(flowGauge)flowGauge.show=false;
  if(pickedFlowCell<0)return;
  const all=$('maximum').checked;
  const state=flowCellState(pickedFlowCell,all);
  const visible=Boolean(state)&&$('flow').checked;
  const reading=$('picked');
  reading.hidden=!visible;
  if(!visible)return;
  const time=all?'máximo en los tiempos guardados':'minuto '+fmt(meta.times_s[frame]/60,1);
  const meters=state.vertical/100;
  const text=meters>0?fmt(meters)+' m de altura simulada del lahar':
   state.depth>=5?'Altura sin muestra guardada para este punto':'Sin flujo simulado en este punto';
  reading.textContent=text+' · '+time;
  if(meters<=0)return;
  const [lon,lat]=pickedFlowLocation;
  const ground=elevation(lon,lat)+.25;
  const base=C.Cartesian3.fromDegrees(lon,lat,ground);
  const top=C.Cartesian3.fromDegrees(lon,lat,ground+meters);
  flowGauge??=viewer.entities.add({
   polyline:{width:3,arcType:C.ArcType.NONE,material:new C.PolylineOutlineMaterialProperty({
    color:C.Color.WHITE,outlineColor:C.Color.fromCssColorString('#38261e'),outlineWidth:1
   })},
   point:{pixelSize:7,color:C.Color.WHITE,outlineColor:C.Color.fromCssColorString('#38261e'),outlineWidth:1},
   label:{font:'bold 13px Arial',showBackground:true,backgroundColor:C.Color.BLACK.withAlpha(.75),
    pixelOffset:new C.Cartesian2(0,-17)}
  });
  flowGauge.position=top;
  flowGauge.polyline.positions=[base,top];
  flowGauge.label.text=fmt(meters)+' m';
  flowGauge.show=true;
  viewer.scene.requestRender();
 }
 function flowBounds(){
  let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
  const cells=combinedGrid?.cells||corners;
  for(let i=0;i<cells.length;i+=3){
   west=Math.min(west,cells[i]);
   east=Math.max(east,cells[i]);
   south=Math.min(south,cells[i+1]);
   north=Math.max(north,cells[i+1]);
  }
  return [west,south,east,north];
 }
 function ensureCoverageLayer(){
  try{
   const cells=combinedGrid?.cells||corners;
   visualGrid??=LaharVisual.flowTopology(cells);
   const provider=LaharVisual.coverageProvider(C,flowBounds(),cells,visualGrid,depths(true),flowColors,depthClass);
   coverageLayer=viewer.imageryLayers.addImageryProvider(provider);
   coverageLayer.alpha=.90;
   orderSurfaceLayers();
  }catch(_){
   coverageUnavailable=true;
  }
 }
 async function loadMaterialDetail(){
  if(materialRequest)return materialRequest;
  materialRequest=(async()=>{
   const response=await fetch(root+'acabado-lahar-v1.json?v=1');
   if(!response.ok)throw Error('Detalle de sedimentos temporalmente no disponible.');
   const index=await response.json();
   const keys=joint?['pita','santa']:[archive?'santa':'pita'];
   const proofs=[{geometry:meta.geometry.sha256,depth:current.sha256},secondary?.proof];
   const fields=await Promise.all(keys.map(async(key,i)=>{
    const info=index[key],proof=proofs[i];
    if(!info||info.geometry!==proof.geometry||info.depth!==proof.depth||info.steps!==meta.times_s.length)
     throw Error('Las texturas físicas corresponden a otra corrida.');
    const values=await compressed({...info,url:'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/'+root+info.file},Uint8Array);
    if(values.length!==info.steps*2*info.cells)throw Error('Detalle de sedimentos incompleto.');
    return {values,n:info.cells};
   }));
   materialDetail=fields;
   $('depositStatus').textContent='';
   draw();
  })().catch(error=>{
   if($('deposits').checked)$('depositStatus').textContent=error.message;
   materialRequest=null;
  });
  return materialRequest;
 }
 function materialByte(run,index,isDeposit){
  const block=materialDetail?.[run];
  return index<0||!block?0:block.values[(frame*2+Number(isDeposit))*block.n+index];
 }
 function materialCell(index,primaryWins,isDeposit){
  const n=meta.cell_count;
  const left=index<n?index:-1;
  const right=joint?(index<n?combinedGrid.matched[index]:combinedGrid.remaining[index-n]):-1;
  if(isDeposit)return Math.max(materialByte(0,left,true),materialByte(1,right,true));
  return primaryWins?materialByte(0,left,false):materialByte(1,right,false);
 }
 function drawDeposits(visible,all){
  const show=visible&&!all&&$('deposits').checked&&materialDetail;
  if(depositLayer&&(!show||depositFrame!==frame)){
   viewer.imageryLayers.remove(depositLayer);
   depositLayer=null;
  }
  if(!show||depositLayer)return;
  const cells=combinedGrid?.cells||corners,values=depths(false);
  const deposits=new Uint16Array(values.length);
  for(let i=0;i<values.length;i++){
   if(values[i]<5)deposits[i]=materialCell(i,true,true)*5;
  }
  if(!deposits.some(value=>value>=10))return;
  visualGrid??=LaharVisual.flowTopology(cells);
  const provider=LaharVisual.coverageProvider(C,flowBounds(),cells,visualGrid,deposits,depositColors,value=>value<25?0:value<100?1:2);
  depositLayer=viewer.imageryLayers.addImageryProvider(provider);
  depositLayer.alpha=.77;
  depositFrame=frame;
  orderSurfaceLayers();
 }
 function draw(){
  if(waterMesh){viewer.scene.primitives.remove(waterMesh);waterMesh=null;}
  const visible=Boolean(data)&&$('flow').checked&&(population?.showsSimulation()??true);
  const all=$('maximum').checked;
  $('flowLens').disabled=!visible || all;
  const natural=!all && $('mudFinish').checked;
  const tones=natural?['#c5aa84','#927050','#594238']:['#ffd47b','#f2964c','#b9502e'];
  $('ordinaryLegend').querySelectorAll('i').forEach((el,i)=>el.style.background=tones[i]);
  drawDeposits(visible,all);
  for(const entity of viewer.entities.values){
   if(entity.name==='Alcance en el San Pedro durante 150 minutos')entity.show=all&&visible;
  }
  if(visible&&all&&!coverageLayer&&!coverageUnavailable)ensureCoverageLayer();
  if(coverageLayer)coverageLayer.show=visible&&all;
  if(!visible||(all&&coverageLayer)){viewer.scene.requestRender();return;}
  const indices=[],positions=[],colors=[],cellColors=[],surface=[],direction=[],uv=[],dryEdges=[],cutCorners=[];
  const cells=combinedGrid?.cells||corners, depth=depths(all);
  visualGrid??=LaharVisual.flowTopology(cells);
  const {colors:cornerColors,counts}=LaharVisual.flowCornerColors(visualGrid,depth,flowColors,depthClass);
  const heights=new Float32Array(depth.length);
  for(let i=0;i<depth.length;i++){
   if(depth[i]>=5)heights[i]=flowCellState(i,all).vertical/100;
  }
  const bankHeights=LaharVisual.flowCornerHeights(visualGrid,depth,heights,counts);
  const texturePhase=all?0:frame*.21;
  for(let i=0;i<cells.length/12;i++){
    if(depth[i]<5)continue;
    const rgba=flowColors[depthClass(depth[i])],k=positions.length/3;
    const [red,green,blue]=rgba;
   const bearing=all?0:materialCell(i,!flowCellState(i,false).useOther,false);
    const first=i*4;
    const dry=LaharVisual.exteriorSides(visualGrid,depth,i);
    const rounded=LaharVisual.roundedCorners(visualGrid,counts,i,dry);
    let centerLon=0,centerLat=0,mx=0,my=0;
    for(let j=0;j<4;j++){
     const g=(i*4+j)*3, lon=cells[g],lat=cells[g+1];
     const vertex=visualGrid.corners[first+j];
     const p=C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat)+bankHeights[vertex]+.25);
     const colorIndex=vertex*3;
     positions.push(p.x,p.y,p.z);
     colors.push(cornerColors[colorIndex],cornerColors[colorIndex+1],cornerColors[colorIndex+2],rgba[3]);
     cellColors.push(red,green,blue);
     const x=(lon+78.44)*111300,y=(lat+.33)*111130;
     surface.push(x,y,texturePhase);direction.push(bearing);uv.push(...cellCoordinates[j]);dryEdges.push(...dry);cutCorners.push(...rounded);
     centerLon+=lon/4;centerLat+=lat/4;mx+=x;my+=y;
    }
    const center=C.Cartesian3.fromDegrees(centerLon,centerLat,elevation(centerLon,centerLat)+heights[i]+.25);
    positions.push(center.x,center.y,center.z);colors.push(...rgba);
    cellColors.push(red,green,blue);
    surface.push(mx/4,my/4,texturePhase);direction.push(bearing);uv.push(.5,.5);dryEdges.push(...dry);cutCorners.push(...rounded);
    indices.push(k,k+1,k+4,k+1,k+2,k+4,k+2,k+3,k+4,k+3,k,k+4);
  }
  if(positions.length){
   const p=new Float64Array(positions);
   if(!indices.length){$('flowLens').disabled=true;viewer.scene.requestRender();return;}
  const geometry=new C.Geometry({attributes:{
    position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:p}),
    color:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.UNSIGNED_BYTE,componentsPerAttribute:4,
     normalize:true,values:new Uint8Array(colors)}),
    cellColor:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.UNSIGNED_BYTE,componentsPerAttribute:3,
     normalize:true,values:new Uint8Array(cellColors)}),
    cellPosition:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:2,
     values:new Float32Array(uv)}),
    dryEdges:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.UNSIGNED_BYTE,componentsPerAttribute:4,
     values:new Uint8Array(dryEdges)}),
    cutCorners:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.UNSIGNED_BYTE,componentsPerAttribute:4,
     values:new Uint8Array(cutCorners)}),
    flowDirection:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.UNSIGNED_BYTE,componentsPerAttribute:1,values:new Uint8Array(direction)}),
    flowPosition:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:3,
     values:new Float32Array(surface)})
   },indices:new Uint32Array(indices),primitiveType:C.PrimitiveType.TRIANGLES,
   boundingSphere:C.BoundingSphere.fromVertices(p)});
   waterMesh=viewer.scene.primitives.add(new C.Primitive({geometryInstances:new C.GeometryInstance({geometry}),
    appearance:LaharVisual.flowAppearance(C,natural),asynchronous:false,allowPicking:false}));
  }viewer.scene.requestRender();
 }
 function update(){
  if(!data)return;
  const all=$('maximum').checked;
  const metrics=all?{...current.maximums,...meta.adaptation?.sampled_urban_maxima}:current.metrics_by_frame[frame];
  $('depthLabel').textContent=all?'mayor espesor muestreado en esa área durante 150 min':'mayor espesor en esa área, en el tiempo mostrado';
  $('speedLabel').textContent=all?'mayor velocidad muestreada donde hubo al menos 5 cm de flujo':'mayor velocidad en esa área, en el tiempo mostrado';
  $('time').disabled=all;
  $('time').value=frame;
  const minutes=fmt(meta.times_s[frame]/60,0);
  const origin=meta.adaptation?'desde los aportes en el Cotopaxi':'desde la entrada del flujo';
  $('timeLabel').textContent=all?'Todo el recorrido de 150 min':`${minutes} min ${origin}`;
  $('area').textContent=fmt(metrics.urban_wet_km2);
  $('depth').textContent=fmt(metrics.urban_depth_max_m)+' m';
  $('speed').textContent=fmt(metrics.urban_speed_max_m_s*3.6,1)+' km/h';
  if(joint){
   $('phase').textContent=all?'Cada color reúne lugares alcanzados en algún momento de su corrida.':'Ambas corridas avanzan con el mismo reloj desde los aportes del Cotopaxi.';
  }else if(all){
   $('phase').textContent='El color muestra el mayor espesor alcanzado en cada lugar durante los 150 minutos.';
  }else if(frame<5){
   $('phase').textContent=meta.adaptation?'Durante los primeros 15 minutos entra agua en las nueve fuentes del Cotopaxi.':'La mezcla sigue entrando al río Pita durante los primeros 15 minutos.';
  }else{
   $('phase').textContent='Terminó el aporte inicial. El flujo sigue avanzando, erosionando y depositando sedimentos.';
  }
  if(guided)followCamera();
  draw();
  exposure?.time(frame,all);
  population?.time(frame,all);
  updateFlowReading();
 }
 async function loadCase(){
  stop();
  if(coverageLayer)viewer.imageryLayers.remove(coverageLayer);
  coverageLayer=null;
  coverageUnavailable=false;
  $('follow').disabled=true;
  data=null;
  draw();
  $('loading').hidden=false;$('loading').textContent='Cargando el cálculo elegido…';
  $('play').disabled=true;$('time').disabled=true;$('maximum').disabled=true;
  const ready=await hydrologyLoad;
  hydrologyLoad=null;
  if(ready.error)throw ready.error;
  const [primary,other]=ready.values;
  ({data,maxima,verticalMaxima}=primary);
  secondary=other;
  if(joint)combinedGrid=alignGrids();
  current=meta.cases[0];
  frame=archive?meta.times_s.length-1:30;$('maximum').checked=archive;$('play').disabled=false;$('maximum').disabled=false;$('follow').disabled=false;$('loading').hidden=true;$('story').textContent='Entrada hipotética de '+fmt(current.mixture_input_m3/1e6,0)+' millones de m³ de mezcla en 15 minutos. El cálculo sigue el flujo durante 150 minutos; no representa una erupción pronosticada.';$('balance').textContent='Diferencia en el balance del flujo y del lecho: '+(current.mixture_balance_relative_error*100<.001?'menor del 0,001 %':fmt(current.mixture_balance_relative_error*100,5)+' %')+'. Este control numérico no valida el escenario real.';$('report').href=root+current.report;$('input').href=root+current.id+'-input.txt';
  if(meta.adaptation){$('intro').textContent='Pulsa «Seguir el lahar» para ver el avance desde el Cotopaxi. Con «Enfocar Pita» o «Enfocar Santa Clara» puedes explorar el alcance en cada cauce.';const a=meta.adaptation;$('story').textContent='Aporte inicial de '+fmt(a.water_input_m3/1e6,2)+' millones de m³ de agua en nueve puntos del flanco norte. El modelo calcula el arrastre y depósito de sedimentos durante 150 minutos.';$('noticeTitle').textContent='Adaptación de un estudio';$('noticeText').textContent='No está validada para predecir una erupción. Usa un terreno global de 30 m y ubicaciones aproximadas de las fuentes; difiere del modelo original.';$('inputMethod').textContent='Se aplican los nueve hidrogramas de agua del estudio de 2025: liberación simultánea, pico a los 2,5 minutos y fin a los 15 minutos. La concentración inicial de sólidos es cero; aumenta por erosión. No son las antiguas entradas hipotéticas de mezcla de 10, 30 y 60 millones de m³.';$('terrainMethod').textContent='Terreno Copernicus GLO-30, de unos 30 m, que puede incluir vegetación y edificios. Se corrigieron solo depresiones que requerían elevar el terreno hasta 2 m. No es el MDT fotogramétrico fino del estudio. Las fuentes se digitalizaron de su mapa y no son sus coordenadas GIS originales. No se modificó la animación para imponer una llegada publicada.';$('studyResults').hidden=false;const b=a.city_arrival_bracket_s;$('arrival').textContent=b?fmt(b[0]/60,2)+'–'+fmt(b[1]/60,2)+' min':'No alcanzó el área en 150 min';const section=a.section;const passage=section.integrated_m3.north_m3;$('transport').textContent=passage>0&&passage<10000?fmt(passage,0)+' m³':fmt(passage/1e6,2)+' millones de m³';$('scientificReport').href=root+a.scientific_report;$('hydrograph').href=root+a.section_hydrograph;}
  if(meta.adaptation)$('terrainMethod').textContent+=' En pantalla, el espesor se dibuja sobre un terreno fijo para que la erosión no oculte el flujo. Las cotas exactas permanecen en los resultados numéricos. Los máximos del área pueden estar dentro de cañones; no son profundidades uniformes en las calles.';
  if(meta.adaptation?.terrain?.model_file==='municipal_hybrid_30m.tif'){
   $('noticeTitle').textContent='Terreno municipal incorporado';
   $('noticeText').textContent='El cálculo incorpora el MDT municipal nativo de 3 m en una malla de 30 m. Sigue siendo un escenario exploratorio sin validación predictiva local; la referencia vertical y la transición al terreno regional tienen incertidumbre.';
   $('terrainMethod').textContent='Se incorporó el MDT municipal de la capa 2023, nativo de 3 m, remuestreado a la malla física de 30 m. Fuera de su cobertura se conserva Copernicus; una transición de 500 m evita un salto brusco, sin aplicar una corrección vertical supuesta. No se excavó el río ni se impusieron tiempos de llegada. Las muestras LiDAR presentan diferencias de altura cercanas a 27–29 m frente al MDT y no se fusionaron sin resolver su referencia. El terreno visual permanece fijo; los resultados numéricos conservan erosión y depósito. Los máximos pueden estar dentro de cañones y no equivalen a una altura uniforme en las calles.';
  }
  if(archive){
   $('intro').textContent='Esta es la corrida inicial que muestra el paso por Santa Clara hasta la ESPE. Desactiva «Todo el recorrido» para elegir un minuto.';
   $('noticeTitle').textContent='Corrida inicial · Santa Clara y ESPE';
   $('noticeText').textContent='Usa terreno Copernicus de 30 m. Reproduce el recorrido por Santa Clara cerca de la ESPE y deja una interrupción en el Pita intermedio. Es un escenario exploratorio.';
  }
  $('branchComparison').hidden=current.id!=='reference-mdt30';
  if(joint){
   $('intro').textContent='Compara el Pita y el Santa Clara. Pulsa «Seguir el lahar» para verlo avanzar en 3D desde el Cotopaxi.';
   $('noticeTitle').textContent='Dos simulaciones en un mapa';
   $('noticeText').textContent='Ambas corridas usan el mismo reloj y la misma escala de espesores. En las celdas donde coinciden se muestra el mayor espesor calculado de las dos.';
   $('story').hidden=true;
   $('branchComparison').hidden=true;
   $('studyResults').hidden=true;
   $('singleMetrics').hidden=true;
   $('singleResults').hidden=true;
   $('espeStatus').textContent='Santa Clara toca el campus al minuto 95:45 en la corrida inicial. La municipal toca el lado cercano al Pita al 102:15.';
   route();
  }
  if((params.has('edificio')||params.get('analisis')==='poblacion')&&/^\d+$/.test(params.get('instante')||'')){
   frame=Math.min(meta.times_s.length-1,Number(params.get('instante')));
   $('maximum').checked=params.get('recorrido')==='1';
  }
  update();
  if(graphicSettings?.scale>1||$('deposits').checked)void loadMaterialDetail();
 }
 function hierarchy(coords){return new C.PolygonHierarchy(C.Cartesian3.fromDegreesArray(coords[0].slice(0,-1).flatMap(p=>[p[0],p[1]])),coords.slice(1).map(r=>new C.PolygonHierarchy(C.Cartesian3.fromDegreesArray(r.slice(0,-1).flatMap(p=>[p[0],p[1]])))));}
 function illustratedWindow(feature,local,axes,seed,anchor,floorHeight){
  if(feature.osmId!=='w832825964')return null;
  // The marked pane is near the south end of the east facade.
  const [north,south]=feature.geometry.coordinates[0].slice(0,2).map(([lon,lat])=>
   C.Matrix4.multiplyByPoint(local,C.Cartesian3.fromDegrees(lon,lat),new C.Cartesian3())
  );
  const length=Math.hypot(north.x-south.x,north.y-south.y);
  const tx=(north.x-south.x)/length,ty=(north.y-south.y)/length;
  const spacing=3.3;
  const panel=(south.x*tx+south.y*ty+.13*length)/spacing+seed;
  const center=(Math.floor(panel)+.5-seed)*spacing;
  const along=center-(south.x*tx+south.y*ty);
  const x=south.x+tx*along,y=south.y+ty*along;
  const z=2.555*floorHeight;
  const facing=Math.atan2(-tx,ty);
  const ground=C.Matrix4.multiplyByPoint(axes,new C.Cartesian3(x,y,0),new C.Cartesian3());
  const location=C.Cartographic.fromCartesian(ground);
  return {
   shader:[x,y,z,facing],
   aim:C.Cartesian3.fromRadians(location.longitude,location.latitude,anchor+z),
   heading:C.Math.zeroToTwoPi(Math.atan2(-ty,tx))
  };
 }
 function focusIllustratedWindow(window){
  viewer.camera.flyToBoundingSphere(new C.BoundingSphere(window.aim,.55),{
   offset:new C.HeadingPitchRange(window.heading+.10,C.Math.toRadians(-4),9.5),
   duration:1.35
  });
 }
 function buildingAppearance(atlas,axes,origin,windowPortrait,slots=0){
  const encoded=C.EncodedCartesian3.fromCartesian(origin);
  const vec=({x,y,z})=>`vec3(${x.toFixed(8)},${y.toFixed(8)},${z.toFixed(8)})`;
  const axis=i=>vec(C.Cartesian3.fromElements(axes[i*4],axes[i*4+1],axes[i*4+2]));
  const appearance=new C.PerInstanceColorAppearance({translucent:false,closed:true,vertexShaderSource:`
   in vec3 position3DHigh;
   in vec3 position3DLow;
   in vec3 normal;
   in vec4 color;
   in float batchId;
   out vec3 v_surface;
   out vec3 v_normal;
   flat out vec3 v_roof;
   flat out vec3 v_style;
   flat out float v_floorRows;
   out vec2 v_roofPosition;
   flat out vec3 v_roofRegion;
   flat out vec4 v_window;
   flat out float v_exposureSlot;
   out vec3 v_positionEC;
   out vec3 v_normalEC;
   const vec3 east=${axis(0)}, north=${axis(1)}, up=${axis(2)};

   void main(){
    vec3 local=(position3DHigh-${vec(encoded.high)})+(position3DLow-${vec(encoded.low)});
    vec2 horizontal=vec2(dot(local,east),dot(local,north));
    vec4 style=czm_batchTable_surfaceStyle(batchId);
    float curvature=dot(horizontal,horizontal)/(2.0*6378137.0);
    v_surface=vec3(horizontal,dot(local,up)+curvature-style.x);
    v_normal=vec3(dot(normal,east),dot(normal,north),dot(normal,up));
    v_roof=color.rgb;
    v_style=style.yzw;
    v_floorRows=czm_batchTable_floorRows(batchId);
    vec4 box=czm_batchTable_roofBox(batchId);
    v_roofPosition=(horizontal-box.xy)*box.zw;
    v_roofRegion=czm_batchTable_roofRegion(batchId);
    v_window=czm_batchTable_illustratedWindow(batchId);
    v_exposureSlot=czm_batchTable_exposureSlot(batchId);
    vec4 position=czm_computePosition();
    v_positionEC=(czm_modelViewRelativeToEye*position).xyz;
    v_normalEC=czm_normal*normal;
    gl_Position=czm_modelViewProjectionRelativeToEye*position;
   }
  `,fragmentShaderSource:`
   in vec3 v_surface;
   in vec3 v_normal;
   flat in vec3 v_roof;
   flat in vec3 v_style;
   flat in float v_floorRows;
   in vec2 v_roofPosition;
   flat in vec3 v_roofRegion;
   flat in vec4 v_window;
   flat in float v_exposureSlot;
   in vec3 v_positionEC;
   in vec3 v_normalEC;
   const bool closeup=${slots===0};
   const vec2 atlasSize=vec2(${atlas.width??atlas.canvas.width}.0,${atlas.height??atlas.canvas.height}.0);

   // Fade repeated details at a distance to keep oblique drone views stable.
   float band(float x,float halfWidth,float aa){
    return 1.0-smoothstep(halfWidth-aa,halfWidth+aa,abs(fract(x)-0.5));
   }

   float noise(vec2 p){
    vec2 i=floor(p), f=fract(p);
    vec4 phases=vec4(0.0,1.0,19.0,20.0)+dot(i,vec2(1.0,19.0));
    vec4 samples=fract(sin(phases*12.9898)*43758.5453);
    vec2 w=f*f*(3.0-2.0*f);
    return mix(mix(samples.x,samples.y,w.x),mix(samples.z,samples.w,w.x),w.y);
   }

   void main(){
    vec3 n=normalize(v_normal);
    float solar=max(dot(n,normalize(vec3(-0.52,-0.37,0.77))),0.0);
    float bounce=0.035*max(0.0,1.0-abs(n.z));
    float light=0.49+0.52*solar+bounce;
    if(closeup)light=0.47+0.53*pow(max(dot(n,normalize(vec3(-0.52,-0.37,0.77))),0.0),0.82);
    czm_materialInput exposureInput;
    exposureInput.st=vec2(-2.0-(mod(v_exposureSlot,256.0)+0.5)/256.0,
     (floor(v_exposureSlot/256.0)+0.5)/${Math.max(1,Math.ceil(slots/256))}.0);
    exposureInput.normalEC=vec3(0.0,0.0,1.0);
    czm_material theme=czm_getMaterial(exposureInput);
    vec3 thematic=theme.diffuse*(0.88+0.12*light);
    if(theme.alpha>.995){
     out_FragColor=czm_gammaCorrect(vec4(thematic,1.0));
     return;
    }
    if(n.z>0.60){
     vec2 uv=clamp(v_roofPosition,0.0,1.0);
     vec2 pixel=v_roofRegion.xy+vec2(uv.x,1.0-uv.y)*max(0.0,v_roofRegion.z-1.0)+0.5;
     czm_materialInput roofInput;
     roofInput.st=vec2(pixel.x/atlasSize.x,1.0-pixel.y/atlasSize.y);
     roofInput.normalEC=vec3(0.0,0.0,1.0);
     czm_material aerial=czm_getMaterial(roofInput);
     float detail=1.0-smoothstep(0.12,0.35,length(fwidth(v_roofPosition)));
     float nearRoof=1.0-smoothstep(0.36,2.4,length(fwidth(v_surface.xy)));
     float grain=(noise(v_surface.xy*0.92)-0.5)*0.15*nearRoof;
     float wear=(noise(v_surface.xy*0.24+v_style.y*13.0)-0.5)*0.20;
     float seam=band(v_surface.y/.83,.042,.025)*nearRoof*.11;
     vec3 sampledRoof=clamp((aerial.diffuse-0.40)*1.055+0.40,0.0,1.0);
     vec3 roof=mix(v_roof*(0.95+grain+wear-seam),sampledRoof,step(1.0,v_roofRegion.z)*detail*0.97*aerial.alpha);
     if(closeup || nearRoof>.01){
      float fine=1.0-smoothstep(.07,.23,length(fwidth(v_surface.xy)));
      float aggregate=(noise(v_surface.xy*17.0)-.5)*.13*fine;
      float mottling=(noise(v_surface.xy*2.5)-.5)*.11*nearRoof;
      float slopeLight=pow(clamp(n.z,0.0,1.0),5.0);
      roof*=.96+aggregate+mottling+.055*slopeLight;
      roof*=.76+.24*light;
      // Keep measured aerial color. Add grazing highlights only to unresolved finishes.
      float fallback=1.0-step(1.0,v_roofRegion.z)*aerial.alpha;
      float corrugation=cos(39.27*v_surface.y)*fine*nearRoof;
      roof*=1.0+fallback*(.075*corrugation-.16*seam);
      float glancing=1.0-clamp(abs(dot(normalize(v_normalEC),normalize(v_positionEC))),0.0,1.0);
      roof+=vec3(.10,.12,.14)*glancing*glancing*nearRoof*(.3+.7*fallback);
     }
     out_FragColor=czm_gammaCorrect(vec4(mix(roof*(0.93+0.07*light),thematic,theme.alpha),1.0));
     return;
    }
    float style=v_style.x, seed=v_style.y;
    vec2 tangent=vec2(-n.y,n.x)/max(length(n.xy),0.01);
    vec2 wall=vec2(dot(tangent,v_surface.xy),v_surface.z);
    float spacing=style==1.0?3.3:(style==2.0?5.4:mix(2.25,3.35,seed));
    vec2 panel=vec2(wall.x/spacing+seed,wall.y/v_style.z-0.055);
    vec2 aa=clamp(fwidth(panel),vec2(0.008),vec2(0.16));
    float detail=1.0-smoothstep(0.13,0.52,max(fwidth(panel.x),fwidth(panel.y)));
    float width=style==1.0?0.42:mix(0.22,0.35,seed);
    float windows=band(panel.x,width,aa.x)*band(panel.y,0.22,aa.y)*detail;
    float windowFrame=max(band(panel.x,0.014,aa.x),band(panel.y-.058,0.012,aa.y)*.64)*windows;
    float sill=band(panel.x,width+.051,aa.x)*band(panel.y+.235,0.018,aa.y)*detail;
    float trim=band(panel.x,width+.027,aa.x)*band(panel.y,0.244,aa.y)*detail;
    float floorEdge=band(panel.y+0.49,0.027,aa.y)*detail;
    float permitted=step(0.0,wall.y)*(1.0-step(v_floorRows,wall.y/v_style.z));
    windows*=permitted;
    windowFrame*=permitted;
    sill*=permitted;
    trim*=permitted;
    floorEdge*=permitted;
    vec3 plaster=mix(vec3(0.62,0.57,0.50),vec3(0.80,0.77,0.71),seed);
    float brick=step(0.83,seed)*(1.0-step(0.5,style));
    plaster=mix(plaster,vec3(0.57,0.36,0.28),brick*0.76);
    vec3 glass=mix(vec3(0.25,0.28,0.28),vec3(0.35,0.41,0.43),seed);
    if(style==1.0){plaster=mix(vec3(0.70,0.68,0.62),vec3(0.82,0.81,0.77),seed);glass=vec3(0.23,0.34,0.38);}
    if(style==2.0){
     plaster=mix(vec3(0.72,0.64,0.53),vec3(0.59,0.48,0.38),band(wall.y/9.0,0.084,0.022));
     windows*=1.0-smoothstep(4.0,5.0,wall.y);floorEdge*=0.30;
    }
    if(style==3.0){plaster=mix(vec3(0.54,0.57,0.55),vec3(0.75,0.72,0.65),seed);windows*=0.30;}
    float openings=noise(floor(panel)+vec2(seed*15.0,floor(n.x*4.5)));
    float reflection=smoothstep(0.20,0.78,fract(panel.y));
    glass*=mix(0.67,1.39,reflection)*mix(0.78,1.14,openings);
    vec2 masonry=vec2(wall.x/0.38+0.5*mod(floor(wall.y/0.135),2.0),wall.y/0.135);
    float mortar=band(masonry.x+0.5,0.029,0.04)+band(masonry.y+0.5,0.040,0.04);
    float closeDetail=1.0-smoothstep(0.22,0.8,length(fwidth(masonry)));
    plaster=mix(plaster,vec3(0.62,0.55,0.46),min(1.0,mortar)*brick*closeDetail*0.62);
    float weather=0.88+0.19*noise(wall*vec2(0.42,0.23)+seed*8.0);
    float stain=(noise(wall*vec2(1.4,0.34)+seed*23.0)-0.5)*.13;
    vec3 facade=plaster*(weather+stain)*(1.0-0.075*floorEdge);
    facade=mix(facade,vec3(.44,.40,.36),trim*.68);
    facade=mix(facade,glass,windows*(0.97-0.58*windowFrame));
    facade=mix(facade,plaster*.63,sill*.81);
    facade*=mix(0.72,1.0,smoothstep(0.0,1.12,wall.y));
    if(closeup || detail>.01){
     vec3 farFinish=facade;
     float fine=1.0-smoothstep(.045,.22,length(fwidth(wall)));
     float roughness=(noise(wall*17.0)-.5)*.16*fine+(noise(wall*2.8)-.5)*.09;
     float runoff=noise(vec2(wall.x*3.0,wall.y*.24)+seed*31.0);
     facade*=1.0+roughness-.13*smoothstep(.56,.95,runoff);
     float plinth=1.0-smoothstep(.13,.22,wall.y);
     facade=mix(facade,facade*vec3(.66,.68,.69),plinth);
     vec2 pane=fract(panel)-.5;
     float bevel=1.0-smoothstep(.01,.07,min(width-abs(pane.x),.22-abs(pane.y)));
     float facing=abs(dot(normalize(-v_positionEC),normalize(v_normalEC)));
     float sky=pow(1.0-facing,3.0)*.58+smoothstep(-.13,.21,pane.y)*.26;
     vec3 reflected=mix(glass*.56,vec3(.48,.60,.66),sky);
     reflected*=.84+.20*openings;
     facade=mix(facade,reflected,windows*.94);
     facade=mix(facade,plaster*.33,windows*bevel*.62);
     facade=mix(facade,vec3(.54,.55,.53),windowFrame*.67);
     facade=mix(facade,plaster*1.12,sill*.33);
     float lintel=band(panel.y-.245,.030,aa.y)*band(panel.x,width+.04,aa.x)*permitted*detail;
     facade=mix(facade,plaster*.79,lintel*.48);
     facade*=mix(.63,1.0,smoothstep(0.0,.55,wall.y));
     // Recessed glazing, sky reflection and overhang occlusion in wall coordinates.
     float horizon=smoothstep(-.12,.12,pane.y+.09*(openings-.5));
     float shadowEdge=smoothstep(.08,.21,pane.y)*windows;
     float curtain=step(.67,openings)*(1.0-smoothstep(.01,.06,abs(pane.x-.13)));
     facade+=windows*(1.0-windowFrame)*(.04+.12*sky)*mix(vec3(.32,.28,.21),vec3(.60,.78,.94),horizon);
     facade=mix(facade,vec3(.61,.54,.44),curtain*windows*.29);
     facade*=1.0-.33*shadowEdge-.17*band(panel.y+.275,.038,aa.y)*trim;
     float cornice=abs(v_floorRows*v_style.z-wall.y);
     // Indirect light varies smoothly from the terrain to the upper facade.
     float openSky=smoothstep(0.,min(10.,max(2.,v_floorRows*v_style.z)),wall.y);
     facade*=mix(vec3(.82,.79,.74),vec3(1.01,1.025,1.045),openSky);
     float sillShade=band(panel.y+.27,.044,aa.y)*band(panel.x,width+.025,aa.x);
     facade*=1.0-.21*sillShade*permitted;
     facade+=vec3(.12,.13,.13)*windowFrame*solar;
     facade*=.78+.22*smoothstep(.0,.36,cornice);
     facade=mix(farFinish,facade,detail);
    }
    vec2 paneNormal=vec2(cos(v_window.w),sin(v_window.w));
    if(v_window.z>0.0&&dot(n.xy,paneNormal)>.97&&abs(dot(v_surface.xy-v_window.xy,paneNormal))<.34){
     float center=floor(dot(tangent,v_window.xy)/spacing+seed)+.5;
     const float portraitHeight=.82;
     const float portraitWidth=portraitHeight*1.40;
     float aboveSill=wall.y-v_window.z+.59;
     vec2 p=vec2((panel.x-center)*spacing/portraitWidth+.5,aboveSill/portraitHeight);
     float windowDetail=1.0-smoothstep(.065,.16,length(fwidth(vec2(wall.x/1.58,wall.y/1.13))));
     float panelInterior=windows*windowDetail*step(abs(panel.x-center),.48)*step(abs(wall.y-v_window.z),.65);
     float interior=(.75+.25*smoothstep(.0,.9,aboveSill))*panelInterior;
     facade=mix(facade,vec3(.45,.39,.28),interior*.46);
     if(p.x>0.0&&p.x<1.0&&p.y>0.0&&p.y<1.0){
      czm_materialInput portraitInput;
      portraitInput.st=vec2(-p.x,p.y);
      portraitInput.normalEC=vec3(0.0,0.0,1.0);
      czm_material portrait=czm_getMaterial(portraitInput);
      vec3 behindGlass=portrait.diffuse*vec3(.74,.77,.79)+vec3(.028,.041,.044);
      facade=mix(facade,behindGlass,portrait.alpha*panelInterior*.96);
     }
    }
    float aerialDepth=smoothstep(350.,6400.,length(v_positionEC));
    vec3 finish=mix(facade*light,vec3(.58,.65,.69),.16*aerialDepth);
    out_FragColor=czm_gammaCorrect(vec4(mix(finish,thematic,theme.alpha),1.0));
   }
  `});
  appearance.material=new C.Material({translucent:false,fabric:{
   uniforms:{roofImage:atlas.canvas,windowImage:windowPortrait||roofAtlas(null,0).canvas,
    exposureImage:roofAtlas(null,0).canvas,exposureEnabled:0.0},
   source:`
    czm_material czm_getMaterial(czm_materialInput materialInput){
     czm_material material=czm_getDefaultMaterial(materialInput);
     vec2 st=materialInput.st;
     if(st.x<-2.0){
      vec4 c=exposureEnabled>0.5?texture(exposureImage,vec2(-st.x-2.0,1.0-st.y)):vec4(0.0);
      material.diffuse=c.rgb;
      material.alpha=c.a;
      return material;
     }
     vec4 pixel=st.x<0.0?texture(windowImage,vec2(-st.x,st.y)):texture(roofImage,st);
     material.diffuse=pixel.rgb;
     material.alpha=pixel.a;
     return material;
    }`
  }});
  return appearance;
 }

 function roofAtlas(bytes,featureCount,cap=4096){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1;
  if(!bytes||bytes.length<4)return {canvas};
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const width=data.getUint16(0,true),height=data.getUint16(2,true),header=4+featureCount*6;
  const hasPixels=bytes.length===header+3*width*height;
  if(!width||!height||width>4096||height>4096||(!hasPixels&&bytes.length!==header))return {canvas};
  const layout={canvas,width,height,ready:hasPixels,index:feature=>{
   const p=4+feature*6;
   return [data.getUint16(p,true),data.getUint16(p+2,true),data.getUint16(p+4,true)];
  }};
  if(!hasPixels)return layout;
  const w=Math.min(width,cap),h=Math.min(height,cap);
  canvas.width=w;canvas.height=h;
  const context=canvas.getContext('2d'),image=context.createImageData(w,h),pixels=image.data;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const src=header+(Math.floor((y+.5)*height/h)*width+Math.floor((x+.5)*width/w))*3;
   const dst=(y*w+x)*4;
   pixels[dst]=bytes[src];pixels[dst+1]=bytes[src+1];pixels[dst+2]=bytes[src+2];pixels[dst+3]=255;
  }
  context.putImageData(image,0,0);
  return layout;
 }

 function updateBuildingVisibility(){
  const shown=$('buildings').checked;
  const source=$('buildingSource').value;
  if(buildingMesh)buildingMesh.show=shown&&source!=='cesium';
  if(supplementalBuildings)supplementalBuildings.show=shown&&source==='combined';
  if(portraitBuilding)portraitBuilding.show=shown&&source==='combined';
  if(osmBuildings)osmBuildings.show=shown&&source==='cesium';
  if(shadowLayer)shadowLayer.show=shown&&source!=='cesium';
  viewer.scene.requestRender();
 }

 function cesiumBuildingMaterials(tiles,urban,status){
  const blank=new C.TextureUniform({typedArray:new Uint8Array(4),width:1,height:1,repeat:false});
  const shader=new C.CustomShader({lightingModel:C.LightingModel.UNLIT,uniforms:{
   u_photo:{type:C.UniformType.SAMPLER_2D,value:blank},
   u_region:{type:C.UniformType.VEC4,value:new C.Cartesian4(-1,-1,1,1)},
   u_anchor:{type:C.UniformType.VEC3,value:C.Cartesian3.fromDegrees(-78.44,-.33)}
  },fragmentShaderText:`
   void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial material){
    vec3 p=fsInput.attributes.positionWC;
    vec3 n=normalize(czm_inverseViewRotation*fsInput.attributes.normalEC);
    vec3 up=normalize(p), east=normalize(vec3(-p.y,p.x,0.0)), north=cross(up,east);
    float roof=dot(n,up);
    float sun=0.68+0.32*max(0.0,dot(n,-0.52*east-0.37*north+0.77*up));
    float id=float(fsInput.featureIds.featureId_0);
    float hue=fract(sin(id*13.6531+1.71)*4311.531);
    vec3 finish=mix(vec3(0.60,0.55,0.49),vec3(0.80,0.77,0.70),hue);
    if(roof>0.65){
     vec2 lonlat=degrees(vec2(atan(p.y,p.x),atan(p.z,length(p.xy)*0.99330562)));
     vec2 uv=(lonlat-u_region.xy)/(u_region.zw-u_region.xy);
     if(all(greaterThanEqual(uv,vec2(0.0)))&&all(lessThanEqual(uv,vec2(1.0)))){
      vec4 photo=texture(u_photo,vec2(uv.x,1.0-uv.y));
      finish=mix(finish,photo.rgb,smoothstep(0.22,0.93,photo.a));
     }
    }else{
     vec3 wallDirection=normalize(cross(n,up));
     // Finish patterns are visual and fade as their projected size approaches one pixel.
     vec3 local=p-u_anchor;
     vec2 panel=vec2(dot(local,wallDirection)/mix(2.1,3.3,hue),dot(local,up)/3.0+hue);
     vec2 density=fwidth(panel);
     vec2 soft=clamp(density,vec2(.015),vec2(.16));
     vec2 vf=abs(fract(panel)-0.5);
     vec2 mask=1.0-smoothstep(vec2(.27,.18)-soft,vec2(.27,.18)+soft,vf);
     float nearDetail=1.0-smoothstep(.17,.51,max(density.x,density.y));
     if(hue<.24)finish=mix(finish,vec3(.52,.36,.30),.45);
     float patina=.93+.09*sin(local.x*.66+local.y*.48)*sin(local.z*.7+hue*5.0);
     float frame=1.0-smoothstep(.014-soft.x,.014+soft.x,vf.x);
     float sill=1.0-smoothstep(.022-soft.y,.022+soft.y,abs(fract(panel.y+.21)-.5));
     vec3 glass=mix(vec3(.19,.25,.27),vec3(.42,.47,.45),smoothstep(.18,.78,fract(panel.y)));
     finish=mix(finish*patina,glass,mask.x*mask.y*nearDetail*(.83-frame*.30));
     finish=mix(finish,vec3(.43,.41,.36),mask.x*sill*nearDetail*.61);
    }
    material.diffuse=pow(clamp(finish*sun,0.0,1.0),vec3(2.2));
   }`});
  tiles.customShader=shader;

  const base='https://geoide.ruminahui.gob.ec/image/rest/services/';
  const sources=['ortofoto_urbano_gadmur','otf/ortofotos_2026_preliminar_ws'];
  const cache=new Map();
  let flight,active,credited=false;
  async function capturePhoto(bounds,size,signal){
   const query=new URLSearchParams({bbox:bounds.join(','),bboxSR:'4326',imageSR:'4326',
    size:`${size},${size}`,format:'png32',transparent:'true',f:'image'});
   for(const source of sources){
    const url=base+source+'/MapServer/export?'+query;
    const response=await fetch(url,{signal});
    if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))continue;
    const photo=await createImageBitmap(await response.blob());
    const canvas=document.createElement('canvas');
    canvas.width=photo.width;canvas.height=photo.height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(photo,0,0);
    photo.close();
    const data=ctx.getImageData(0,0,canvas.width,canvas.height);
    canvas.width=canvas.height=1;
    let count=0,total=0;
    for(let i=3;i<data.data.length;i+=509*4){count+=data.data[i]>200?1:0;total++;}
    if(count/total<.12)continue;
    return new C.TextureUniform({typedArray:new Uint8Array(data.data.buffer),width:data.width,height:data.height,repeat:false});
   }
   return null;
  }
  async function update(){
   if(!tiles.show)return;
   const camera=viewer.camera;
   const ray=camera.getPickRay(new C.Cartesian2(viewer.canvas.clientWidth*.5,viewer.canvas.clientHeight*.5));
   const point=ray&&viewer.scene.globe.pick(ray,viewer.scene);
   const target=point?C.Cartographic.fromCartesian(point):camera.positionCartographic;
   const lon=C.Math.toDegrees(target.longitude),lat=C.Math.toDegrees(target.latitude);
   const height=camera.positionCartographic.height-elevation(lon,lat);
   if(lon<urban[0]||lon>urban[2]||lat<urban[1]||lat>urban[3]||height>5800)return;
   const step=height<650?.007:.016,size=height<650?1792:1408;
   const x=Math.round(lon/step)*step,y=Math.round(lat/step)*step;
   const key=`${size}/${x.toFixed(4)}/${y.toFixed(4)}`;
   if(active===key||flight?.key===key)return;
   flight?.controller.abort();
   const controller=new AbortController(),request={key,controller};
   flight=request;
   try{
    const bounds=[x-step,y-step,x+step,y+step].map(v=>Number(v.toFixed(5)));
    let photo=cache.get(key);
    if(!photo){
     photo=await capturePhoto(bounds,size,controller.signal);
     if(!photo||flight!==request)return;
     cache.set(key,photo);
     if(cache.size>3)cache.delete(cache.keys().next().value);
    }
    shader.setUniform('u_photo',photo);
    shader.setUniform('u_region',new C.Cartesian4(...bounds));
    active=key;
    status.dataset.roofPhoto='ready';
    if(!credited){
     viewer.cesiumWidget.creditDisplay.addStaticCredit(new C.Credit('<a href="https://geoide.ruminahui.gob.ec/catastro/" target="_blank" rel="noopener">Ortofoto GAD Rumiñahui</a>',true));
     credited=true;
    }
    viewer.scene.requestRender();
   }catch(_){
    // A photo that cannot be read leaves the visual finish available.
   }finally{if(flight===request)flight=null;}
  }
  viewer.camera.moveEnd.addEventListener(update);
  $('buildingSource').addEventListener('change',update);
  $('buildings').addEventListener('change',update);
  void update();
 }

 async function addCesiumBuildings(){
  const controls=$('buildingSource'),status=$('buildingCesiumStatus');
  const accessToken=String(window.ECUADOR_IMAGERY_CONFIG?.accessToken||'').trim();
  if(!accessToken){status.textContent='Capa de Cesium pendiente de configurar.';return;}
  try{
   const resource=await C.IonResource.fromAssetId(96188,{accessToken});
   const tiles=await C.Cesium3DTileset.fromUrl(resource,{enableShowOutline:false,
    maximumScreenSpaceError:graphicSettings?.buildings??10,shadows:C.ShadowMode.DISABLED});
   // Compare the reference elevations of the two datasets in the urban corridor.
   // The observed median difference was about 25 m across the four urban samples.
   const center=C.Cartesian3.fromDegrees(-78.44,-.33);
   const lowered=C.Cartesian3.fromDegrees(-78.44,-.33,-25);
   tiles.modelMatrix=C.Matrix4.fromTranslation(C.Cartesian3.subtract(lowered,center,new C.Cartesian3()));
   tiles.style=new C.Cesium3DTileStyle({color:`Boolean(\${feature['cesium#color']}) ? color(\${feature['cesium#color']}) : color('#c1b9ac')`});
   const urban=[-78.508,-.402,-78.392,-.271],configured=new WeakSet();
   tiles.tileVisible.addEventListener(tile=>{
    const content=tile.content;
    if(!content.featuresLength||configured.has(content))return;
    for(let i=0;i<content.featuresLength;i++){
     const feature=content.getFeature(i);
     const lon=feature.getProperty('cesium#longitude'),lat=feature.getProperty('cesium#latitude');
     feature.show=Number.isFinite(lon)&&Number.isFinite(lat)&&lon>=urban[0]&&lon<=urban[2]&&lat>=urban[1]&&lat<=urban[3];
    }
    configured.add(content);
   });
   tiles.initialTilesLoaded.addEventListener(()=>{
    status.textContent='Cesium OSM Buildings disponible para Sangolquí y alrededores.';
   });
   tiles.tileFailed.addEventListener(()=>{
    status.textContent='Algunos bloques de Cesium tardaron en cargar. El catastro está disponible.';
   });
   osmBuildings=viewer.scene.primitives.add(tiles);
   controls.querySelector('[value=cesium]').disabled=false;
   status.textContent='Capa de Cesium disponible para comparar.';
   updateBuildingVisibility();
   if(!window.laharReel)cesiumBuildingMaterials(tiles,urban,status);
  }catch(_){status.textContent='No respondió la capa de Cesium. La vista combinada sigue disponible.';}
 }

 function floorLabel(levels,source){
  if(source==='review')return 'Pisos por verificar';
  if(!Number.isFinite(levels))return 'Pisos sin dato';
  const label=fmt(levels,0)+(levels===1?' piso':' pisos');
  if(source==='espe')return label+' según el estudio de la ESPE';
  if(source==='unverified')return label+' registrados en el catastro · por verificar';
  return label+(source==='osm'?' según OpenStreetMap':' según el catastro');
 }

 function buildingGeometries({geometry,parts,roof,anchor,base,top}){
  const vertexFormat=C.PerInstanceColorAppearance.VERTEX_FORMAT;
  const atHeight=ring=>C.Cartesian3.fromDegreesArrayHeights(ring.flatMap(([lon,lat,z])=>[lon,lat,anchor+z]));
  if(parts)return parts.map(part=>new C.PolygonGeometry({
   polygonHierarchy:new C.PolygonHierarchy(atHeight(part.ring)),perPositionHeight:true,
   extrudedHeight:part.bottom===undefined?base:anchor+part.bottom,vertexFormat
  }));
  if(roof?.length){
   const positions=ring=>atHeight(ring.slice(0,-1));
   return roof.map(([outer,...holes])=>new C.PolygonGeometry({
    polygonHierarchy:new C.PolygonHierarchy(positions(outer),holes.map(ring=>new C.PolygonHierarchy(positions(ring)))),
    perPositionHeight:true,extrudedHeight:base,vertexFormat
   }));
  }
  const polygons=geometry.type==='MultiPolygon'?geometry.coordinates:[geometry.coordinates];
  return polygons.filter(coords=>coords[0].length>=4).map(coords=>new C.PolygonGeometry({
   polygonHierarchy:hierarchy(coords),height:base,extrudedHeight:top,vertexFormat
  }));
 }

 async function buildings(){
  const supportedFootprints=['c0ffe6b158443f76','46986134ccf2e9ea'];
  const hasSurfaceData=supportedFootprints.includes(meta.buildings.sha256?.slice(0,16));
  const readSurface=(file,sha256,timeout)=>hasSurfaceData?compressed({file,sha256,timeout,
   url:'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/'+root+file},Uint8Array).catch(()=>null):null;
  const revisionFile='building-revision-20261124-v4.json.gz';
  const revisionsAsset={file:revisionFile,timeout:8500,sha256:'ec7d036e62bca23ed23c420cee4b6a32aa176e960a81cef3820a03da571976a8',
   url:'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/'+root+revisionFile};
  const lidarFile='building-lidar-sangolqui-20261127-v1.json.gz';
  const lidarAsset={file:lidarFile,timeout:8500,sha256:'e0f52ddd17dc9f668f8c8c6c177a6b8677d628324380b51aaf3e238e413a939b',
   url:'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/'+root+lidarFile};
  const auditAssets=[
   ['confirmacion-retornos-edificios-20261128.json.gz','45d292c632f2e9b0fe86e50aa0138ef94f0cf4d7fa434796f154f2ca01440768'],
   ['confirmacion-bordes-edificios-20261128.json.gz','81757f65045741d29ff865892b27a834681b5c90d1de68a57b061f09bc8f65c6'],
   ['revision-individual-cruces-20261128.json.gz','f4b82fbbc77e4118eb2dea64ac337119089fe08da41e7f46a64817be9071ed62'],
   ['revision-integral-edificios-20261128.json.gz','d2efe74e69cefc689bf57b8df36fee0f91ff413172d4a45282b089d9562b8661']
  ].map(([file,sha256])=>({file,sha256,timeout:6500,url:'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/'+root+file}));
  let auditHash,campusHash;
  async function loadAudit(){
   const read=asset=>compressed(asset).then(value=>({value,sha256:asset.sha256})).catch(()=>null);
   const latest=await read(auditAssets[0]);
   const available=latest??(await Promise.all(auditAssets.slice(1).map(read))).find(Boolean);
   auditHash=available?.sha256;
   return available?.value??null;
  }
  async function readCampus(){
   const response=await fetch(root+'referencia-lidar/ajustes-espe.json',{signal:AbortSignal.timeout(8500)});
   if(!response.ok)return null;
   const bytes=await response.arrayBuffer();
   if(crypto.subtle){
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    campusHash=Array.from(new Uint8Array(hash),value=>value.toString(16).padStart(2,'0')).join('');
   }
   return JSON.parse(new TextDecoder().decode(bytes));
  }
  function readPortrait(){
   const file='persona-ventana-espe.webp?v=1';
   const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
   const get=url=>C.Resource.fetchImage({url});
   if(local)return get(root+file).catch(()=>null);
   const path='inundaciones-ecuador/'+root+file;
   return get('https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/'+path)
    .catch(()=>get('https://cdn.jsdelivr.net/gh/stevanjazziel-ui/geoportal-catastro@main/'+path)).catch(()=>null);
  }
  const [json,materials,roofIndex,revision,windowPortrait,lidar,roofModels,campusCorrections,fullAudit]=await Promise.all([compressed(meta.buildings),
   readSurface('building-materials-v1.bin.gz','fe7dfc426d1527db3cc0a74fd8104b7995adef018ade9b2281620f7de59cbe8d',8000),
   hasSurfaceData?compressed({path:'lahars-cubiertas-indice.bin.gz',sha256:'bde39107689ea72237b38596b289eb43a3a5410c4c94d7a4ff6eaadfba2e832b',timeout:6500},Uint8Array).catch(()=>null):null,
   hasSurfaceData?compressed(revisionsAsset).catch(()=>null):null,
   readPortrait(),
   hasSurfaceData?compressed(lidarAsset).catch(()=>null):null,
   hasSurfaceData?compressed({file:'cubiertas-lidar-3d-20261127-v1.json.gz',timeout:10000,sha256:'5f84037566b3e84fd3eacfb6a4cabfc2e9a9b980702cef4d99617c710b787589',url:'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/'+root+'cubiertas-lidar-3d-20261127-v1.json.gz'}).catch(()=>null):null,
   hasSurfaceData?readCampus().catch(()=>null):null,
   hasSurfaceData?loadAudit():null]);
  const verified=revision?.schema===1&&revision.cadastre.includes(meta.buildings.sha256)?revision:null;
  const lidarHeights=verified&&lidar?.schema===1&&lidar.revisionSha256===revisionsAsset.sha256?lidar:null;
  const audit=verified&&fullAudit?.schema===1&&fullAudit.revisionSha256===revisionsAsset.sha256&&
   fullAudit.cadastre.includes(meta.buildings.sha256)?fullAudit:null;
  const styles=materials?.length===json.features.length*5?materials:null;
  const atlas=roofAtlas(roofIndex,json.features.length);
  const origin=C.Cartesian3.fromDegrees(-78.44,-.33);
  const axes=C.Transforms.eastNorthUpToFixedFrame(origin);
  const local=C.Matrix4.inverseTransformation(axes,new C.Matrix4());
  const attr=value=>new C.GeometryInstanceAttribute({componentDatatype:C.ComponentDatatype.FLOAT,
   componentsPerAttribute:value.length,value});
  const roofs=[[164,166,160],[151,119,104],[178,180,176],[126,136,137],[172,139,121]];
  const instances=[],extraInstances=[],portraitInstances=[],shadowFootprints=[];
  const extras=verified?.extras||[];
  const duplicates=new Set(verified?.duplicateIndices||[]);
  const overlaps=new Set(verified?.overlappingMunicipal||[]);
  const auditedOverlaps=new Set(audit?.overlap||[]);
  const features=json.features.concat(extras.map(row=>({geometry:row.geometry,osmId:row.osmId,roofColor:row.color,levelState:row.levelState,campusReview:row.campusReview,
   properties:{floors:row.levels,height_m:row.height,height_origin:row.heightSource}})),
   (audit?.new||[]).map(row=>({geometry:row.geometry,osmId:row.id,roofColor:row.color,observedRoof:true,
    properties:{floors:null,height_m:row.height,height_origin:'lidar-2024'}})));
  const heightSource={'lidar-2024':'estimada con LiDAR municipal de 2024','lidar':'estimada con LiDAR municipal',
   'osm-height':'registrada en OpenStreetMap',
   'osm-levels':'estimada con los pisos de OpenStreetMap','catastro':'estimada con los pisos del catastro',approx:'aproximada para visualización'};
  const records=new Map();
  for(const [index,feature] of features.entries()){
   if(index&&index%1500===0)await new Promise(resolve=>setTimeout(resolve,0));
   if(duplicates.has(index))continue;
   const p=feature.properties,external=Boolean(feature.osmId),change=verified?.revisions[index];
   const buildingKey=external?feature.osmId:'cat-'+index;
   if(audit?.hide[buildingKey])continue;
   const corrected=campusCorrections?.[buildingKey];
   const separateRoof=audit?.topology?.[buildingKey];
   const geometry=corrected?.geometry??separateRoof?.geometry??feature.geometry;
   const previousHeight=change?.[0]??p.height_m;
   const measuredHeight=separateRoof?.height??(external?lidarHeights?.complementary[feature.osmId]:lidarHeights?.municipal[index]);
   const height=corrected?.height??measuredHeight??previousHeight;
   const auditedLevels=!corrected&&Boolean(audit?.review[buildingKey]);
   const levelSource=corrected?'espe':auditedLevels?'review':
    change?.[3]??feature.levelState??(external?'osm':p.floors>=5?'unverified':'catastro');
   const levels=corrected?.levels??(auditedLevels?null:change?change[1]:p.height_origin.includes('supuesto')?null:p.floors);
   const roof=separateRoof?.roof??(verified&&roofModels?.[buildingKey]);
   const polygons=geometry.type==='MultiPolygon'?geometry.coordinates:[geometry.coordinates];
   const offset=index*5;
   const source=styles?.[offset+3]??0;
   const style=corrected?3:feature.campusReview?1:styles?.[offset+4]??0;
   let wallHeight=height;
   if(roof?.length&&!corrected?.parts){
    const heights=roof.flatMap(([outer])=>outer.slice(0,-1).map(point=>point[2])).sort((a,b)=>a-b);
    wallHeight=Math.min(height,heights[Math.floor(heights.length*.25)]??height);
   }
   const hasIllustratedWindow=feature.osmId==='w832825964';
   // The decorative bays are sized to the visible wall; the building record keeps its own documented storey count.
   const visualRows=Number.isFinite(levels)&&levels>0?levels:Math.max(1,Math.round(wallHeight/3));
   const floorRows=corrected?.parts?0:hasIllustratedWindow?4:visualRows;
   const floorHeight=hasIllustratedWindow?3:floorRows>0?Math.max(.95,wallHeight/floorRows):3;
   const seed=((Math.imul(index+1,2654435761)>>>0)%997)/997;
   const rgb=feature.roofColor??(source?Array.from(styles.subarray(offset,offset+3)):roofs[Math.floor(seed*roofs.length)]);
   const color=C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromBytes(...rgb));
   const region=(!external&&atlas.index?.(index))||[0,0,0];
   const roofRegion=attr(region);
   let west=Infinity,east=-Infinity,north=-Infinity,south=Infinity,low=Infinity,high=-Infinity;
   for(const polygon of polygons)for(const [lon,lat] of polygon[0]){
    west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);north=Math.max(north,lat);
    const z=elevation(lon,lat);low=Math.min(low,z);high=Math.max(high,z);
   }
   if(!Number.isFinite(west+east+south+north))continue;
   const buildingBounds=[west,south,east,north];
   const needsAnchor=external||p.base_m+height<=low+.25||p.base_m>high+1.5;
   const anchor=separateRoof?elevation(...separateRoof.anchor):
    needsAnchor?elevation((west+east)/2,(south+north)/2):p.base_m;
   const base=Math.min(low-.20,anchor);
   const top=anchor+height;
   if(height>=6 && height<=40 && (corrected || !external)){
    const lon=(west+east)/2,lat=(south+north)/2;
    const distance=Math.hypot(lon-campusCenter[0],lat-campusCenter[1])*111130;
    const width=Math.max(east-west,north-south)*111130;
    const rank=distance+(corrected?0:180)-height*2;
    if(distance<620 && width>=14 && width<90 && (!urbanFocus || rank<urbanFocus.rank)){
     urbanFocus={lon,lat,z:anchor+height*.5,range:Math.max(89,width*2.25,height*5),rank};
    }
   }
   const illustration=illustratedWindow(feature,local,axes,seed,anchor,floorHeight);
   if(illustration)windowDetail=illustration;
   const attributes={color,surfaceStyle:attr([anchor,style,seed,floorHeight]),floorRows:attr([floorRows]),roofRegion,roofBox:attr([0,0,1,1]),
    illustratedWindow:attr(illustration?.shader||[0,0,0,0]),exposureSlot:attr([index])};
   if(region[2]){
    if(separateRoof){
     const original=feature.geometry.type==='MultiPolygon'?feature.geometry.coordinates:[feature.geometry.coordinates];
     const originalRings=original.flatMap(polygon=>polygon[0]);
     const x=originalRings.map(p=>p[0]),y=originalRings.map(p=>p[1]);
     west=Math.min(...x);east=Math.max(...x);south=Math.min(...y);north=Math.max(...y);
    }
    const lower=C.Matrix4.multiplyByPoint(local,C.Cartesian3.fromDegrees(west,south,top),new C.Cartesian3());
    const upper=C.Matrix4.multiplyByPoint(local,C.Cartesian3.fromDegrees(east,north,top),new C.Cartesian3());
    attributes.roofBox=attr([lower.x,lower.y,1/Math.max(.05,upper.x-lower.x),1/Math.max(.05,upper.y-lower.y)]);
   }
   const roofSource=region[2]?'Textura de cubierta derivada de la ortofoto municipal.':['Color de cubierta aproximado.','Color de cubierta tomado de la ortofoto municipal.',
    'Color de cubierta tomado de la ortofoto preliminar municipal de 2026.'][source];
   const reference=corrected?'lidar-2024':measuredHeight===undefined?
    (change?.[2]??(external?p.height_origin:levels===null?'approx':'catastro')):'lidar-2024';
   const campusName=corrected?.name??feature.campusReview;
   const name=campusName?campusName+' · ':'';
   const footprintSource=campusName?'Huella revisada con LiDAR, ortofoto y documentación del campus. ':
    feature.observedRoof?'Huella de Microsoft cotejada con cubierta LiDAR y ortofoto municipal. ':
    external?'Huella de OpenStreetMap. '+(feature.roofColor?'Color de cubierta de la ortofoto municipal. ':''):roofSource+' ';
   const heightReview=!corrected&&measuredHeight!==undefined&&Math.abs(height-previousHeight)>=2-1e-6?
    'Altura anterior del visor '+fmt(previousHeight,1)+' m. Diferencia por revisar. ':'';
   const steps=audit?.edge?.[buildingKey]||[];
   const stepInfo=steps.length?'Desnivel medido con LiDAR respecto de otra cubierta: '+steps.map(v=>fmt(v,1)+' m').join(', ')+'. ':'';
   const id={building:true,slot:index,text:name+floorLabel(levels,levelSource)+' · '+fmt(height,1)+' m de altura '+heightSource[reference]+
    '. '+footprintSource+
    (auditedLevels?'La altura medida difiere del número de pisos registrado. ':'')+heightReview+
    (separateRoof?'Cubierta separada de la construcción vecina con evidencia LiDAR. ':'')+
    stepInfo+
    ((audit?auditedOverlaps.has(buildingKey):overlaps.has(index))?'Cruce con otra huella por revisar. ':'')+(corrected?.note??'Fachada aproximada.')};
   const destination=illustration?portraitInstances:external?extraInstances:instances;
   const record={key:buildingKey,slot:index,geometry,roof,parts:corrected?.parts,anchor,base,top,
    bounds:buildingBounds,name:campusName||'',description:id.text,region, rgb,
    style,seed,floorHeight,floorRows,roofBox:attributes.roofBox.value,windowShader:illustration?.shader,
    atlas:destination===instances?atlas:null,windowImage:illustration?windowPortrait:null};
   const shapes=buildingGeometries(record);
   for(const geometry of shapes)destination.push(new C.GeometryInstance({geometry,id,attributes}));
   if(shapes.length&&exposure)records.set(index,record);
   if(record.parts||roof?.length){id.text+=' Cubierta modelada con LiDAR.';record.description=id.text;}
   if(!external&&Number.isFinite(height)&&height>0){
    for(const coords of polygons)if(coords[0].length>=4)shadowFootprints.push({outline:coords[0],height});
   }
  }
  const appearances=[];
  const createAppearance=(texture,portrait,slots=features.length)=>{
   const built=buildingAppearance(texture,axes,origin,portrait,slots);
   if(slots)appearances.push(built);
   return built;
  };
  buildingMesh=viewer.scene.primitives.add(new C.Primitive({geometryInstances:instances,
   appearance:createAppearance(atlas),asynchronous:true}));
  if(extraInstances.length){
   supplementalBuildings=viewer.scene.primitives.add(new C.Primitive({geometryInstances:extraInstances,
    appearance:createAppearance(roofAtlas(null,0)),asynchronous:true,show:false}));
   viewer.cesiumWidget.creditDisplay.addStaticCredit(new C.Credit('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap colaboradores · ODbL</a>',true));
  }
  if(audit?.new.length)viewer.cesiumWidget.creditDisplay.addStaticCredit(new C.Credit(
   '<a href="https://github.com/microsoft/GlobalMLBuildingFootprints" target="_blank" rel="noopener">Microsoft Building Footprints · CDLA Permissive 2.0</a>',true));
  if(portraitInstances.length){
   portraitBuilding=viewer.scene.primitives.add(new C.Primitive({geometryInstances:portraitInstances,
    appearance:createAppearance(roofAtlas(null,0),windowPortrait),asynchronous:false,show:false}));
  }
  const texturedBuildingMesh=buildingMesh;
  const atlasLoad=atlas.index?readSurface('building-roof-atlas-v2.bin.gz','4e240643a81ca5cc0be53fc6cb2bb01e92442435a7e9bc41bae492c586dc9dbc').then(bytes=>{
   if(!bytes||viewer.isDestroyed()||texturedBuildingMesh.isDestroyed())return;
   const photo=roofAtlas(bytes,json.features.length,matchMedia('(pointer:coarse)').matches?2048:4096);
   if(!photo.ready||photo.width!==atlas.width||photo.height!==atlas.height)return;
   atlas.canvas=photo.canvas;atlas.ready=true;
   texturedBuildingMesh.appearance.material.uniforms.roofImage=atlas.canvas;
   viewer.scene.requestRender();
  }).catch(()=>{}):null;
  function miniBuilding(record){
   const [x,y,width]=record.region;
   const texture=roofAtlas(null,0);
   const attributes={
    color:C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromBytes(...record.rgb)),
    surfaceStyle:attr([record.anchor,record.style,record.seed,record.floorHeight]),
    floorRows:attr([record.floorRows]),roofBox:attr(record.roofBox),
    illustratedWindow:attr(record.windowShader||[0,0,0,0]),exposureSlot:attr([0])
   };
   const hasRoof=width&&record.atlas;
   if(hasRoof){
    texture.width=texture.height=width;
    attributes.roofRegion=attr([0,0,width]);
   }else attributes.roofRegion=attr([0,0,0]);
   const appearance=createAppearance(texture,record.windowImage,0);
   const primitive=new C.Primitive({
    geometryInstances:buildingGeometries(record).map(geometry=>new C.GeometryInstance({geometry,attributes})),
    appearance,asynchronous:false,allowPicking:false
   });
   if(hasRoof){
    function paintRoof(){
     if(!atlas.ready||primitive.isDestroyed())return;
     const crop=document.createElement('canvas');
     crop.width=crop.height=width;
     const sx=atlas.canvas.width/atlas.width,sy=atlas.canvas.height/atlas.height;
     crop.getContext('2d').drawImage(atlas.canvas,x*sx,y*sy,width*sx,width*sy,0,0,width,width);
     appearance.material.uniforms.roofImage=crop;
     exposure?.redrawMini();
    }
    if(atlas.ready)paintRoof();
    else void atlasLoad?.then(paintRoof);
   }
   return primitive;
  }
  exposure?.register(records,appearances,miniBuilding,{
   slots:features.length,count:records.size,cadastre:meta.buildings.sha256,
   revision:verified?revisionsAsset.sha256:null,audit:audit?auditHash:null,campus:campusHash,
   scenario:current.id,depth:current.sha256,peak:current.max_asset.sha256,geometry:meta.geometry.sha256,
   other:secondary?.proof
  });
  $('buildingSource').disabled=false;
  updateBuildingVisibility();
  const removeReadyListener=viewer.scene.postRender.addEventListener(()=>{
   if(buildingMesh.ready&&(!supplementalBuildings?.show||supplementalBuildings.ready)){
    $('buildingStatus').hidden=true;
    removeReadyListener();
   }
  });
  viewer.scene.requestRender();
  queueBuildingShadows(shadowFootprints);
  if(windowDetail&&params.get('detalle')==='ventana')focusIllustratedWindow(windowDetail);
  void addCesiumBuildings();
 }
 try{
  $(joint?'switchJoint':archive?'switchSantaClara':'switchPita').setAttribute('aria-current','page');
  const [engine,manifest]=await Promise.all([window.laharCesiumReady,fetch(root+(archive?'manifest-cop30.json':'manifest.json'),
   {cache:'no-store',signal:AbortSignal.timeout(20000)})]);
  C=engine;
  if(!manifest.ok)throw Error('No se encontró la ficha del escenario');
  meta=await manifest.json();
  hydrologyLoad=Promise.all([readRun(meta),joint?readSecondary():null]).then(values=>({values}),error=>({error}));
  [corners,terrain,regional]=await Promise.all([compressed(meta.geometry,Float32Array),compressed(meta.terrain,Uint16Array),compressed(meta.regional,Int16Array)]);
  if(corners.length!==meta.cell_count*12||terrain.length!==meta.terrain.rows*meta.terrain.cols)throw Error('Geometría incompleta');
  const scheme=new C.GeographicTilingScheme(),provider=new C.CustomHeightmapTerrainProvider({width:64,height:64,tilingScheme:scheme,credit:meta.adaptation?.terrain?.model_file==='municipal_hybrid_30m.tif'?'MDT GAD Rumiñahui · Copernicus GLO-30 © DLR/Airbus · UE/ESA · SRTM/Mapzen':meta.adaptation?'Copernicus GLO-30 © DLR/Airbus · UE/ESA · contexto Mapzen · Kestrel sin calibración local':'Contexto SRTM/Mapzen · cálculo regional Kestrel sin calibrar',callback:(x,y,level)=>{const r=scheme.tileXYToRectangle(x,y,level),a=new Float32Array(4096);for(let j=0;j<64;j++)for(let i=0;i<64;i++)a[j*64+i]=elevation(C.Math.toDegrees(r.west+(r.east-r.west)*i/63),C.Math.toDegrees(r.north-(r.north-r.south)*j/63));return a;}});
  C.Ion.defaultAccessToken='';viewer=new C.Viewer('viewer',{baseLayer:new C.ImageryLayer(window.EcuadorImagery.fallback(C)),terrainProvider:provider,baseLayerPicker:false,geocoder:false,timeline:false,animation:false,homeButton:false,sceneModePicker:false,navigationHelpButton:false,fullscreenButton:false,infoBox:false,selectionIndicator:false,requestRenderMode:true});viewer.scene.globe.depthTestAgainstTerrain=true;
  lidarReferences=window.attachLidarReferences?.(viewer,C,orderSurfaceLayers);
  exposure=window.LaharExposure?.attach({
   C,viewer,provider,elevation,hierarchy,scenario:joint?'both':archive?'santa':'pita',
   cells:()=>combinedGrid?.cells||corners,
   cellState:index=>flowCellState(index,$('maximum').checked),
   onSelected:()=>population?.openBuilding()
  });
  const profile=$('graphicProfile');
  try{
   const value=localStorage.getItem('laharGrafica');
   if(value==='auto'||Object.hasOwn(profiles,value))profile.value=value;
  }catch{}
  profile.onchange=applyGraphics;
  applyGraphics();
  const sourceProof=doc=>({geometry:doc.geometry.sha256,depth:doc.cases[0].sha256,peak:doc.cases[0].max_asset.sha256});
  population=window.LaharPopulation?.attach({
   C,viewer,hierarchy,scenario:joint?'both':archive?'santa':'pita',
   proof:async()=>{
    const proof={[archive?'santa':'pita']:sourceProof(meta)};
    if(joint){
     const response=await fetch(root+'manifest-cop30.json');
     if(!response.ok)throw Error('No se pudo verificar la corrida de Santa Clara.');
     proof.santa=sourceProof(await response.json());
    }
    return proof;
   },
   theme:config=>exposure?.populationTheme(config),
   focusBuilding:()=>exposure?.focusTheme(),
   closeBuilding:()=>exposure?.close(),
   redraw:()=>{
    $('ordinaryLegend').hidden=!(population?.showsSimulation()??true);
    draw();
   }
  });
  if(params.get('analisis')==='poblacion')population?.open();
  viewer.scene.globe.baseColor=C.Color.fromCssColorString('#59604f');
  gradeImagery(viewer.imageryLayers.get(0));
  void window.EcuadorImagery.connect(viewer,C).then(layer=>{
   if(layer)gradeImagery(layer);
   orderSurfaceLayers();
  });
  reliefLayer=addVisualSurface(LaharVisual.hillshade(meta.terrain,terrain));
  orderSurfaceLayers();
  if(archive)espe();else city();
  placeLabels();
  const referenceSelect=$('municipalReference');
  const referenceStatus=$('municipalStatus');
  referenceSelect.onchange=()=>{
   if(referenceLayer)viewer.imageryLayers.remove(referenceLayer);
   referenceLayer=null;
   const layer=referenceSelect.value;
   referenceStatus.textContent=layer===''?'Activa una capa para consultar el escenario del GAD Rumiñahui.':
    referenceSelect.selectedOptions[0].text+' del escenario municipal. El reloj de la animación controla nuestro cálculo.';
   if(layer!==''){
    const provider=new C.WebMapServiceImageryProvider({
     url:'https://geoide.ruminahui.gob.ec/image/services/LAHAR/lahar_cotopaxi_zona_norte/MapServer/WMSServer',
     layers:layer,parameters:{transparent:true,format:'image/png',version:'1.1.1'},
     rectangle:C.Rectangle.fromDegrees(-78.577,-.712,-78.246,-.217),tileWidth:512,tileHeight:512,
     maximumLevel:15,credit:'Mapa de lahares · GAD Rumiñahui',enablePickFeatures:false
    });
    provider.errorEvent.addEventListener(()=>{
     if(referenceLayer?.imageryProvider===provider)referenceStatus.textContent='El servicio municipal no respondió. Puedes consultar el contraste por tramos.';
    });
    referenceLayer=viewer.imageryLayers.addImageryProvider(provider);
    referenceLayer.alpha=.65;
    orderSurfaceLayers();
   }
   viewer.scene.requestRender();
  };
  referenceSelect.disabled=false;
  $('scenario').value=joint?'joint':meta.cases[0].id;
  $('scenario').disabled=false;
  $('scenario').onchange=()=>{
   const url=new URL(location.href);
   url.searchParams.delete('rio');
   url.searchParams.delete('vista');
   if($('scenario').value==='joint')url.searchParams.set('vista','conjunta');
   if($('scenario').value==='reference-cop30')url.searchParams.set('escenario','espe');
   else url.searchParams.delete('escenario');
   location.assign(url.href);
  };
  $('flowLens').onclick=()=>{
   if(!data || $('maximum').checked)return;
   stop();
   // Select a real cell of this instant. Prefer substantial thickness near the campus.
   const grid=combinedGrid?.cells||corners, cm=depths(false);
   const [x,y]=campusCenter;
   let best=Infinity,target=null;
   for(let i=0;i<cm.length;i++){
    if(!(cm[i]>=5))continue;
    const p=i*12,lon=(grid[p]+grid[p+6])/2,lat=(grid[p+1]+grid[p+7])/2;
    const score=((lon-x)**2+(lat-y)**2)*111130**2+(260/(1+cm[i]/60))**2;
    if(score<best){best=score;target=[lon,lat,flowCellState(i,false).vertical];}
   }
   if(!target){$('flowLens').disabled=true;return;}
   const [lon,lat,d]=target;
   const center=C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat)+d*.01);
   viewer.camera.flyToBoundingSphere(new C.BoundingSphere(center,50),
    {offset:new C.HeadingPitchRange(C.Math.toRadians(22),C.Math.toRadians(-29),345),duration:1.65});
  };
  $('mudFinish').onchange=()=>draw();
  $('streetView').onclick=()=>{
   stop();
   const {lon,lat,z,range}=urbanFocus||{lon:campusCenter[0],lat:campusCenter[1],range:370};
   viewer.camera.flyToBoundingSphere(new C.BoundingSphere(C.Cartesian3.fromDegrees(lon,lat,z??elevation(lon,lat)+6),24),
    {offset:new C.HeadingPitchRange(C.Math.toRadians(312),C.Math.toRadians(-21),range),duration:1.8});
  };
  $('home').onclick=()=>{stop();city();};
  $('espe').onclick=()=>{stop();espe();};
  $('sanPedro').onclick=sanPedro;
  $('caldera').onclick=()=>{stop();caldera();};
  $('route').onclick=()=>{showCoverage();route();};
  $('openAR').onclick=async()=>{
   const url=new URL('lahars-ar.html',location.href);
   url.searchParams.set('scenario',joint?'both':archive?'santa':'pita');
   url.searchParams.set('t',frame);
   url.searchParams.set('all',$('maximum').checked?'1':'0');
   if(params.has('edificio'))url.searchParams.set('edificio',params.get('edificio'));
   if(matchMedia('(pointer:coarse)').matches){location.assign(url.href);return;}
   try{const {showPortalQR}=await import('./lahars-ar-share.js');await showPortalQR(url.href);}
   catch(_){location.assign(url.href);}
  };
  $('time').max=meta.times_s.length-1;
  $('time').oninput=()=>{stop();frame=Number($('time').value);update();};
  $('maximum').onchange=()=>{stop();update();};
  $('flow').onchange=()=>{draw();updateFlowReading();};
  $('deposits').onchange=()=>{
   if($('deposits').checked){
    if($('maximum').checked){$('maximum').checked=false;$('maximum').dispatchEvent(new Event('change'));}
    if(!materialDetail){$('depositStatus').textContent='Cargando depósitos de Kestrel…';void loadMaterialDetail();}
   }
   draw();
  };
  $('buildings').onchange=updateBuildingVisibility;
  $('buildingSource').onchange=updateBuildingVisibility;
  $('play').onclick=()=>{if(timer)stop();else play(false);};
  $('follow').onclick=()=>{if(guided)stop();else{stop();play(true);}};
  for(const [i,source] of (meta.setup.source_references||[meta.setup.source_reference]).entries()){viewer.entities.add({position:C.Cartesian3.fromDegrees(source.model_lon,source.model_lat,elevation(source.model_lon,source.model_lat)+8),point:{pixelSize:7,color:C.Color.ORANGE,outlineColor:C.Color.WHITE,outlineWidth:1},label:i===0&&!meta.adaptation?{text:'Entrada hipotética · río Pita',font:'12px sans-serif',pixelOffset:new C.Cartesian2(0,-20),showBackground:true}:undefined});}
  viewer.screenSpaceEventHandler.setInputAction(e=>{
   pickedFlowCell=-1;
   if(flowGauge)flowGauge.show=false;
   const p=viewer.scene.pick(e.position);
   if(population?.pick(p?.id))return;
   lidarReferences?.pick(p?.id);
   const osm=osmBuildings&&p?.primitive===osmBuildings;
   $('picked').hidden=!p?.id?.building&&!osm;
   if(p?.id?.building){
    $('picked').textContent=p.id.text;
    if(exposure?.select(p.id.slot))$('picked').hidden=true;
   }
   else if(osm){
    exposure?.unavailableCesium();
    const height=p.getProperty('cesium#estimatedHeight');
    const tagged=p.getProperty('building:levels');
    const levels=/^[1-9]\d*$/.test(String(tagged))?Number(tagged):null;
    $('picked').textContent=floorLabel(levels,'osm')+(Number.isFinite(height)?' · '+fmt(height,1)+' m de altura estimada por Cesium.':'.');
   }
   else if(data&&$('flow').checked&&(population?.showsSimulation()??true)){
    const ray=viewer.camera.getPickRay(e.position);
    const ground=ray&&viewer.scene.globe.pick(ray,viewer.scene);
    if(ground){
     const location=C.Cartographic.fromCartesian(ground);
     pickedFlowCell=flowCellAt(C.Math.toDegrees(location.longitude),C.Math.toDegrees(location.latitude));
     if(pickedFlowCell>=0){
      const cells=combinedGrid?.cells||corners, first=pickedFlowCell*12;
      let lon=0,lat=0;
      for(let j=0;j<12;j+=3){lon+=cells[first+j]/4;lat+=cells[first+j+1]/4;}
      pickedFlowLocation=[lon,lat];
     }
     updateFlowReading();
    }
   }
  },C.ScreenSpaceEventType.LEFT_CLICK);
  await loadCase();
  if(params.get('camara')==='cauce' && !params.has('edificio') && !params.has('analisis')){
   const instant=meta.times_s.indexOf(7200);
   if(instant>=0){frame=instant;$('maximum').checked=false;update();}
   $('flowLens').click();
  }
  showCampus().catch(()=>{$('espeStatus').textContent='Consulta el informe para ver el perímetro y el minuto de llegada.';});
  addRiverReferences().catch(()=>{
   $('pita').title='No respondió el trazado del Pita';
   $('santaClara').title='No respondió el trazado de Santa Clara';
  });
  async function loadBuildings(){
   $('retryBuildings').hidden=true;
   $('buildingStatus').textContent='Cargando edificaciones 3D…';
   $('buildingStatus').hidden=false;
   try{
    await buildings();
    if(params.get('camara')==='urbana' && !params.has('edificio') && !params.has('analisis') && !timer)$('streetView').click();
   }
   catch(_){
    for(const layer of [buildingMesh,supplementalBuildings,portraitBuilding]){
     if(layer)viewer.scene.primitives.remove(layer);
    }
    buildingMesh=supplementalBuildings=portraitBuilding=undefined;
    $('buildingStatus').textContent='No se pudieron cargar las edificaciones. Puedes volver a intentar.';
    $('retryBuildings').hidden=false;
   }
  }
  $('retryBuildings').onclick=loadBuildings;
  void loadBuildings();
 }catch(e){error(e);}
})();
