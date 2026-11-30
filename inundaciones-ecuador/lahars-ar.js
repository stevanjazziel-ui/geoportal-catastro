import {makeScene} from './lahars-ar-scene.js?v=compatibilidad1';
import {photo,roofAtlas} from './lahars-ar-imagery.js?v=zoom2';
import {useXR,useMarker} from './lahars-ar-tracking.js?v=compatibilidad1';
import {showPortalQR} from './lahars-ar-share.js';

const $=id=>document.getElementById(id);
const fmt=(x,d=1)=>Number(x).toLocaleString('es-EC',{maximumFractionDigits:d});
const parameters=new URLSearchParams(location.search);
const valid=(id)=>[...$(id).options].some(option=>option.value===parameters.get(id));
for(const id of ['scenario','sector'])if(valid(id))$(id).value=parameters.get(id);
$('maximum').checked=parameters.get('all')==='1';
const stage=$('stage'), status=text=>{$('status').textContent=text;};
const lightweight=parameters.get('ligero')==='1'||(navigator.deviceMemory??4)<=2;
const qualityPresets={low:lightweight?[.65,5,450]:[.85,4,1400],medium:[1.2,2,3600],high:[1.65,1,7600]};
if(lightweight)$('aerial').checked=false;
const lightLink=new URL(location.href);
lightLink.searchParams.set('ligero','1');
$('lightMode').href=lightLink.href;
const scope=()=>({scenario:$('scenario').value,sector:$('sector').value});
let view,data,mode='3d',active,trackingStarted=false,frame=Math.max(0,Math.min(50,Math.trunc(Number(parameters.get('t'))||0)));
let generation=0,playback,shapeLoad,selectedSlot,analysis,exposureColor,exposureConfig,revision=0,quality='medium';
let analysisSequence=Promise.resolve(),photoRequest,roofRequest,buildingTask,buildingFocus=null,detailTimer,buildingProof=false;
const trace={};
let appleURL,appleTask=0;
const appleCompatible=$('openApple').relList?.supports?.('ar')||
 /iPhone|iPad|iPod/.test(navigator.userAgent)||
 (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const initial=performance.now();
function endpoint(){
 const url=new URL('lahars.html',location.href);
 if($('scenario').value==='both')url.searchParams.set('vista','conjunta');
 if($('scenario').value==='pita')url.searchParams.set('rio','pita');
 if($('scenario').value==='santa')url.searchParams.set('escenario','espe');
 return url;
}
function shareLink(){
 const url=new URL('lahars-ar.html',location.href);
 for(const [key,value] of Object.entries({...scope(),t:frame,all:$('maximum').checked?'1':'0'}))url.searchParams.set(key,value);
 return url.href;
}
$('back').href=endpoint();
$('share').onclick=()=>showPortalQR(shareLink());
$('closeQR').onclick=()=>$('qrDialog').close();
$('closeCard').onclick=()=>{selectedSlot=null;$('card').hidden=true;view?.select(null);};
function rpc(file){
 const worker=new Worker(file);
 const pending=new Map();
 let sequence=0;
 worker.onmessage=({data:{id,result,error,ms}})=>{
  const task=pending.get(id);
  if(!task)return;
  pending.delete(id);
  if(error)task.reject(Error(error));else task.resolve({result,ms});
 };
 worker.onerror=()=>{
  for(const task of pending.values())task.reject(Error('No se pudo preparar el recurso.'));
  pending.clear();
 };
 return (type,args)=>new Promise((resolve,reject)=>{
  const id=++sequence;
  pending.set(id,{resolve,reject});
  worker.postMessage({id,type,args});
 });
}
const load=rpc('lahars-ar-data.js?v=compatibilidad1');
const timeline=fetch('data/lahar-study-times/timeline.json').then(r=>r.ok?r.json():null).catch(()=>null);
let lidarReferences;
function bridges(){
 if($('sector').value==='valle')return [];
 lidarReferences??=fetch('data/sangolqui-lahars/referencia-lidar/capas.json').then(r=>r.ok?r.json():null)
  .then(data=>data?.bridges??[]).catch(()=>[]);
 return lidarReferences;
}
async function updatePhoto(){
 photoRequest?.abort();
 $('imageCredit').hidden=true;
 if(!data||!view)return;
 if(!$('aerial').checked){view.setImagery(null);return;}
 const request=new AbortController();
 photoRequest=request;
 const pixels={low:640,medium:1024,high:1536}[currentQuality()];
 const result=await photo(data.terrain.bbox,pixels,request.signal).catch(()=>null);
 if(request.signal.aborted){result?.texture.dispose();return;}
 if(!result)return;
 view.setImagery(result);
 $('imageCredit').textContent=result.credits;$('imageCredit').hidden=false;
}
$('aerial').onchange=()=>{updatePhoto();};
function getRoofs(){
 roofRequest??=load('roofs',{}).then(({result})=>roofAtlas(result)).catch(()=>{roofRequest=null;return null;});
 return roofRequest;
}
function loadRoofs(token){
 if(lightweight&&currentQuality()==='low')return Promise.resolve();
 return getRoofs().then(atlas=>{if(token===generation&&atlas)view.setRoofAtlas(atlas);});
}
function currentQuality(){
 const q=$('quality').value;
 return q==='auto'?quality:q;
}
if(lightweight||(navigator.deviceMemory??4)<=4||innerWidth<500)quality='low';
function renderFrame(){
 if(!data)return;
 clearApple();
 $('time').value=frame;
 $('minute').textContent=$('maximum').checked?'Todo el recorrido':fmt(data.times[frame]/60)+' min';
 $('time').disabled=$('maximum').checked;
 const start=performance.now();
 view.renderFlow(data.values,$('maximum').checked?data.times.length:frame,Number($('opacity').value)/100);
 trace.frameMs=performance.now()-start;
 updateExposure();
}
function stop(){
 clearInterval(playback);playback=null;$('play').textContent='▶';$('play').ariaLabel='Reproducir';
}
function play(){
 if(!data)return;
 if(playback){stop();return;}
 if($('maximum').checked||frame>=data.times.length-1)frame=0;
 $('maximum').checked=false;
 $('play').textContent='Ⅱ';$('play').ariaLabel='Pausar';
 renderFrame();
 playback=setInterval(()=>{
  frame++;
  renderFrame();
  if(frame>=data.times.length-1)stop();
 },950/Number($('speed').value));
}
const zoomPoints=new Map();
let pinch=null,suppressUntil=0;
function zoomGesture(){
 return Boolean(pinch)||performance.now()<suppressUntil;
}
function fingerSpan(){
 const [a,b]=zoomPoints.values();
 const dx=b.x-a.x,dy=b.y-a.y;
 return {distance:Math.max(1,Math.hypot(dx,dy)),angle:Math.atan2(dy,dx),x:(a.x+b.x)/2,y:(a.y+b.y)/2};
}
stage.addEventListener('pointerdown',event=>{
 if(mode==='3d'||event.pointerType!=='touch'||event.target.closest('a,button,input')||zoomPoints.size>=2)return;
 zoomPoints.set(event.pointerId,{x:event.clientX,y:event.clientY});
 if(zoomPoints.size===2){
  const span=fingerSpan();
  pinch={...span,focus:view.gesturePoint(span.x,span.y),scale:Number($('scale').value),rotation:Number($('rotation').value)};
  for(const id of zoomPoints.keys())stage.setPointerCapture(id);
 }
});
stage.addEventListener('pointermove',event=>{
 if(!zoomPoints.has(event.pointerId))return;
 zoomPoints.set(event.pointerId,{x:event.clientX,y:event.clientY});
 if(!pinch)return;
 const input=$('scale'),span=fingerSpan();
 const size=pinch.scale*span.distance/pinch.distance;
 input.value=Math.min(Number(input.max),Math.max(Number(input.min),size));
 const turn=(span.angle-pinch.angle)*180/Math.PI;
 $('rotation').value=((pinch.rotation-turn+540)%360)-180;
 position(pinch.focus,span);
});
function releaseZoom(event){
 if(!zoomPoints.delete(event.pointerId))return;
 if(pinch){
  suppressUntil=performance.now()+300;
  if(pinch.focus)queueBuildingDetail(view.navigationFocus(pinch.focus));
 }
 pinch=null;
}
for(const type of ['pointerup','pointercancel'])stage.addEventListener(type,releaseZoom);
stage.addEventListener('lostpointercapture',event=>{if(event.target===stage)releaseZoom(event);});
function position(focus,midpoint){
 view.representation(Number($('scale').value),Number($('rotation').value)*Math.PI/180,focus,midpoint);
}
function clearApple(){
 appleTask++;
 if(appleURL){URL.revokeObjectURL(appleURL);appleURL=null;$('openApple').removeAttribute('href');}
 $('openApple').hidden=true;
 $('prepareApple').hidden=mode!=='3d'||!appleCompatible;
}
async function prepareApple(){
 if(!data||!view){
  status('La maqueta todavía se está cargando. Espera a que aparezca el terreno y vuelve a pulsar.');
  return;
 }
 stop();clearApple();
 const token=appleTask,button=$('prepareApple');
 button.disabled=true;
 const appleView=$('appleView').value;
 status('Preparando la maqueta para el iPhone…');
 try{
  const [{buildQuickLook,loadBackdrop}]=await Promise.all([import('./lahars-ar-quicklook.js?v=iphone-play'),buildingTask]);
  if(token!==appleTask)return;
  const backdrop=await loadBackdrop();
  if(token!==appleTask)return;
  const current=$('maximum').checked?data.times.length:frame;
  const timeline=appleView==='play'?{values:data.values,times:data.times}:null;
  const exported=timeline?current:appleView==='extent'?data.times.length:frame;
  const opacity=Number($('opacity').value)/100;
  let exportTask;
  try{
   if(exported!==current)view.renderFlow(data.values,exported,opacity);
   exportTask=buildQuickLook({...view.quickLookSnapshot(),backdrop,timeline});
  }finally{
   if(exported!==current)view.renderFlow(data.values,current,opacity);
  }
  const blob=await exportTask;
  if(token!==appleTask)return;
  appleURL=URL.createObjectURL(blob);
  $('openApple').href=appleURL;
  $('openApple').hidden=false;
  button.hidden=true;
  if(timeline)status('Abre la maqueta y toca ▶ en el reproductor del iPhone.');
  else{
   const moment=appleView==='extent'?'Todo el recorrido':fmt(data.times[frame]/60)+' min';
   status('Toca «Abrir maqueta en la mesa». Vista fija · '+moment+'.');
  }
 }catch(error){
  if(token===appleTask)status('Safari no pudo preparar la vista de mesa. Puedes usar el marcador para reproducir el recorrido.');
 }finally{button.disabled=false;modeUI();}
}
function modeUI(){
 $('startXR').hidden=mode!=='3d'||!trackingStarted||!hasXR;
 $('appleViewRow').hidden=mode!=='3d'||!appleCompatible;
 $('prepareApple').hidden=mode!=='3d'||!appleCompatible||Boolean(appleURL);
 $('openApple').hidden=mode!=='3d'||!appleURL;
 $('startMarker').hidden=$('printMarker').hidden=mode!=='3d';
 $('exitAR').hidden=mode==='3d';
 $('reposition').hidden=mode!=='xr';
 $('scaleRow').hidden=$('rotateRow').hidden=mode==='3d';
 $('reset').textContent=mode==='3d'?'Centrar':'Restablecer';
 $('capture').disabled=mode==='xr';
}
let hasXR=false;
navigator.xr?.isSessionSupported?.('immersive-ar')?.then(result=>{hasXR=result;modeUI();}).catch(()=>{});
function returned(){
 active=null;mode='3d';zoomPoints.clear();pinch=null;suppressUntil=0;
 document.body.classList.remove('xr');modeUI();status('Vista 3D interactiva');
}
function trackingMessage(error,requested){
 if(error.name==='NotAllowedError'||error.name==='SecurityError'){
  return requested==='xr'?'La cámara o la realidad aumentada están bloqueadas. Abre el enlace en Chrome y revisa los permisos del sitio.':
   'Permite la cámara en los ajustes de este sitio y vuelve a pulsar «Usar marcador».';
 }
 if(requested==='xr'){
  if(error.name==='InvalidStateError')return 'Hay otra sesión de realidad aumentada activa. Ciérrala y vuelve a intentar.';
  if(error.stage==='surface')return 'El navegador abrió la cámara, pero no activó la detección de superficies. Puedes usar el marcador.';
  if(error.stage==='graphics')return 'El teléfono no pudo preparar la vista de mesa. Prueba calidad Baja o usa el marcador.';
  return 'El navegador no pudo iniciar la vista de mesa. En Android, comprueba Chrome y Servicios de Google Play para RA. También puedes usar el marcador.';
 }
 if(error.stage==='library')return 'No se pudo descargar el lector del marcador. Revisa la conexión y vuelve a pulsar «Usar marcador».';
 if(error.stage==='video'&&error.name==='Error')return 'La cámara no entregó imagen. Abre el enlace en Safari o Chrome y vuelve a intentar.';
 if(error.name==='NotFoundError')return 'No se encontró una cámara en este dispositivo. La vista 3D sigue disponible.';
 if(error.name==='NotReadableError'||error.name==='AbortError')return 'La cámara está ocupada o no responde. Cierra las apps que la usan y vuelve a intentar.';
 return 'No se pudo iniciar el seguimiento del marcador. La vista 3D sigue disponible.';
}
async function startMode(requested){
 if(active)return;
 if(requested==='marker'&&!navigator.mediaDevices?.getUserMedia){
  $('arBrowserHelp').open=true;
  status('El navegador no dio acceso a la cámara. Si abriste el enlace desde una app, usa «Abrir en el navegador» y permite la cámara.');
  return;
 }
 if(!view){
  status('La vista 3D no pudo iniciarse. Abre el enlace en un navegador con WebGL.');
  return;
 }
 if(!data){
  status('La maqueta todavía se está cargando. Cuando aparezca el terreno, pulsa «Usar marcador» de nuevo.');
  return;
 }
 $('startXR').disabled=$('startMarker').disabled=true;
 try{
  const events={status,finished:returned,zoomGesture,lightweight};
  active=await (requested==='xr'?useXR(view,$('overlay'),events):useMarker(view,stage,events));
  mode=requested;
  document.body.classList.toggle('xr',mode==='xr');
  modeUI();position();
 }catch(error){
  console.warn('No se inició la modalidad AR',requested,error.name,error.stage);
  returned();status(trackingMessage(error,requested));$('arBrowserHelp').open=true;
 }
 finally{$('startXR').disabled=$('startMarker').disabled=false;}
}
$('startXR').onclick=()=>startMode('xr');
$('prepareApple').onclick=prepareApple;
$('appleView').onchange=()=>{clearApple();status('Toca «Colocar sobre una mesa» para preparar la vista elegida.');};
$('startMarker').onclick=()=>startMode('marker');
$('exitAR').onclick=()=>active?.end();
$('reposition').onclick=()=>active?.relocate?.();
$('reset').onclick=()=>{
 if(!view)return;
 if(mode==='3d'){view.reset();return;}
 $('scale').value=.45;$('rotation').value=0;
 view.resetTransform();position();queueBuildingDetail(null);
};
$('scale').oninput=$('rotation').oninput=()=>position();
$('play').onclick=play;
$('restart').onclick=()=>{stop();frame=0;$('maximum').checked=false;renderFrame();};
$('speed').onchange=()=>{if(playback){stop();play();}};
$('maximum').onchange=()=>{stop();renderFrame();};
$('time').oninput=()=>{stop();frame=Number($('time').value);renderFrame();};
$('opacity').oninput=renderFrame;
$('labels').onchange=()=>view?.showReferences($('labels').checked);
$('capture').onclick=()=>{
 if(!view)return;
 const a=document.createElement('a');a.href=view.capture();a.download='lahares-sangolqui-3d.png';a.click();
};
function queueBuildingDetail(focus){
 if(!view||!data||!$('buildings').checked)return;
 clearTimeout(detailTimer);
 if((!focus&&!buildingFocus)||(focus&&buildingFocus&&Math.hypot(focus[0]-buildingFocus[0],focus[1]-buildingFocus[1])<.0012))return;
 const token=generation;
 detailTimer=setTimeout(()=>{
  if(token!==generation)return;
  buildingFocus=focus;
  buildingTask=build();
 },180);
}
async function build(force=false){
 if(!data||!$('buildings').checked){
  view?.showBuildings(false);
  if(selectedSlot!=null)$('closeCard').click();
  return;
 }
 const token=generation;
 try{
  if(force||!shapeLoad)shapeLoad=load('inventory',{bounds:data.terrain.bbox});
  const {result,ms}=await shapeLoad;
  if(token!==generation||!$('buildings').checked)return;
  buildingProof=result.proofMatched;
  if(!result.complete)shapeLoad=null;
  view.setBuildings(result.rows,qualityPresets[currentQuality()][2],parameters.get('edificio'),buildingFocus);
  const roofs=loadRoofs(token);
  trace.buildingsMs=ms;
  trace.buildings=view.stats().buildings;
  updateExposure();
  await roofs;
 }catch(error){
  if(token===generation){shapeLoad=null;status('No se pudieron cargar las construcciones. Desactiva y activa «Edificios» para reintentar.');}
 }
}
$('buildings').onchange=()=>{buildingTask=build();};
function setupExposure(){
 const requested=$('scenario').value,proof=data.proof;
 if(!analysis)analysis=rpc('lahars-exposure-worker.js?v=compatibilidad1');
 if(!exposureConfig){
  const task=analysisSequence.then(async()=>{
   const {result}=await analysis('init',{proof});
   exposureColor=result.colors;
   return analysis('configure',{scenario:requested,threshold:5,cuts:[25,50,75]});
  });
  exposureConfig=task;
  analysisSequence=task.catch(()=>{if(exposureConfig===task)exposureConfig=null;});
 }
 return exposureConfig;
}
$('theme').onchange=()=>{
 $('themeLegend').hidden=!$('theme').checked;
 if($('theme').checked){$('buildings').checked=true;buildingTask=build();}
 else{revision++;view?.tint(null,null);$('stats').textContent='';updateExposure();}
};
async function updateExposure(){
 if(!view||!data||(!$('theme').checked&&selectedSlot==null))return;
 if(!buildingProof){
  const message='La revisión de huellas aún no está disponible. Puedes consultar el análisis en Cesium.';
  $('stats').textContent=message;
  if(selectedSlot!=null)$('buildingMetrics').textContent=message;
  return;
 }
 const serial=++revision;
 const args={frame,all:$('maximum').checked,slot:selectedSlot};
 try{
  await setupExposure();
  if(serial!==revision)return;
  if($('theme').checked){
   const {result}=await analysis('snapshot',{...args,theme:true,stats:true});
   if(serial!==revision)return;
   view.tint(result.categories,exposureColor);
   $('stats').textContent=fmt(result.exposed,0)+' edificaciones expuestas · '+fmt(result.m2,0)+' m² en el inventario';
  }
  if(args.slot!=null){
   const {result}=await analysis('details',args);
   if(serial!==revision||args.slot!==selectedSlot||!result)return;
   view.select(args.slot,result.exposed);
   present(result);
  }
 }catch(error){
  if(serial===revision)$('stats').textContent='No se pudo cargar el índice de exposición. Puedes consultar la ficha en Cesium.';
 }
}
function present(result){
 $('buildingTitle').textContent=result.name||result.id;
 const num=(v,suffix,decimals=1)=>v==null?'—':fmt(v,decimals)+' '+suffix;
 const [from,to]=result.arrival??[];
 const lines=[
  ['Exposición en este instante',num(result.instantPct,'%')],['Máxima instantánea',num(result.maxPct,'%')],
  ['Huella acumulada',num(result.accumulatedPct,'%')],['Superficie total',num(result.totalM2,'m²')],
  ['Superficie expuesta',num(result.shownM2,'m²')],['Superficie sin exposición',num(result.unexposedM2,'m²')],
  ['Espesor máximo',num(result.maxDepthM,'m',2)],['Llegada',to==null?'—':fmt(from/60)+'–'+fmt(to/60)+' min'],
  ['Duración muestreada',result.durationS==null?'—':num(result.durationS/60,'min')]
 ];
 if(result.maxSpeedMS!=null)lines.push(['Velocidad máxima',num(result.maxSpeedMS*3.6,'km/h')]);
 $('buildingMetrics').replaceChildren(...lines.flatMap(([label,value])=>{
  const term=document.createElement('dt'),data=document.createElement('dd');term.textContent=label;data.textContent=value;return [term,data];
 }));
}
function showBuilding(row){
 if(!row||zoomGesture())return;
 selectedSlot=row.slot;
 view.select(row.slot);
 $('card').hidden=false;
 $('buildingTitle').textContent=row.name||row.id;
 $('buildingMetrics').textContent='Cargando exposición…';
 const link=endpoint();link.searchParams.set('edificio',row.id);$('more').href=link;
 updateExposure();
}
async function reload(){
 if(!view)return;
 const token=++generation,start=performance.now();
 stop();$('play').disabled=$('time').disabled=true;
 $('back').href=endpoint();
 $('closeCard').click();
 revision++;shapeLoad=exposureConfig=null;
 clearTimeout(detailTimer);buildingFocus=null;buildingProof=false;
 photoRequest?.abort();$('imageCredit').hidden=true;clearApple();
 data=null;
 status('Cargando el terreno y los resultados…');
 try{
  const {result,ms}=await load('grid',scope());
  if(token!==generation)return;
  data=result;
  frame=Math.min(frame,data.times.length-1);
  trace.loadMs=performance.now()-start;
  trace.workerMs=ms;
  trace.flowBytes=data.coords.byteLength+data.values.byteLength;
  const [pixels,stride]=qualityPresets[currentQuality()];
  view.setQuality(pixels,$('quality').value==='auto');
  view.setGrid(data.terrain,data.coords,stride);
  updatePhoto();
  const streams=$('scenario').value==='both'?['Pita','Santa Clara']:[$('scenario').value==='pita'?'Pita':'Santa Clara'];
  Promise.all([timeline,bridges()]).then(([ref,crossings])=>{if(token===generation&&ref){view.references(ref,streams,crossings);view.showReferences($('labels').checked);}});
  $('play').disabled=false;
  trackingStarted=true;modeUI();
  if(mode==='3d')status(appleCompatible?'En iPhone puedes reproducir el avance sobre una mesa o usar el marcador.':'Vista 3D interactiva');
  renderFrame();buildingTask=build();
  trace.initialMs=performance.now()-initial;
  if(parameters.has('diagnostico'))window.laharARMetrics=trace;
 }catch(error){
  if(token===generation){
   status(error.message+' Puedes regresar al visor Cesium o abrir el mapa de referencia.');
   $('arBrowserHelp').open=true;
  }
 }
}
$('scenario').onchange=reload;
$('sector').onchange=reload;
$('quality').onchange=reload;
try{
 view=makeScene(stage,showBuilding,queueBuildingDetail);
 view.renderer.domElement.addEventListener('webglcontextlost',()=>{
  status('El celular se quedó sin recursos gráficos. Abre el modo ligero para volver a intentar.');
  $('arBrowserHelp').open=true;
 });
 void reload();
}catch(error){status('Este navegador no pudo iniciar WebGL. Abre el simulador principal.');}
