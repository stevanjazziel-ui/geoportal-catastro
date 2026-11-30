import * as T from 'three';

function xrFailure(error,stage){
 return Object.assign(new Error(error.message,{cause:error}),{name:error.name,stage});
}
export async function useXR(view,overlay,events){
 let session;
 try{
  session=await navigator.xr.requestSession('immersive-ar',{
   requiredFeatures:['hit-test'],optionalFeatures:['dom-overlay','anchors'],domOverlay:{root:overlay}
  });
 }catch(error){throw xrFailure(error,'session');}
 let phase='surface',source,placed=false,latest=null,spaceAnchor=null,ticket=0;
 let reticle;
 function blockGesture(event){
  if(events.zoomGesture()||event.target.closest('button,input,select,a,details'))event.preventDefault();
 }
 function cleanup(){
  overlay.removeEventListener('beforexrselect',blockGesture);
  ticket++;source?.cancel();spaceAnchor?.delete();reticle?.removeFromParent();reticle?.geometry.dispose();reticle?.material.dispose();
  view.setMode('3d');events.finished();
 }
 session.addEventListener('end',cleanup,{once:true});
 try{
  const space=await session.requestReferenceSpace('local');
  source=await session.requestHitTestSource({space:await session.requestReferenceSpace('viewer')});
  phase='graphics';
  view.renderer.xr.setFramebufferScaleFactor(.75);
  await view.renderer.xr.setSession(session);
  const model=view.setMode('xr');
  reticle=new T.Mesh(new T.RingGeometry(.045,.06,32).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0x33dbb4,side:T.DoubleSide}));
  reticle.matrixAutoUpdate=false;reticle.visible=false;view.scene.add(reticle);
  function relocate(){
   ticket++;spaceAnchor?.delete();spaceAnchor=null;placed=false;model.visible=false;
   events.status('Mueve el celular sobre una mesa y toca cuando aparezca el círculo.');
  }
  relocate();
  view.frame((_,frame)=>{
   if(!frame)return;
   if(!frame.getViewerPose(space)){model.visible=false;reticle.visible=false;return;}
   latest=null;reticle.visible=false;
   if(placed){
    const pose=spaceAnchor?frame.getPose(spaceAnchor.anchorSpace,space):null;
    model.visible=!spaceAnchor||Boolean(pose);
    if(pose){model.matrix.fromArray(pose.transform.matrix);model.matrixWorldNeedsUpdate=true;}
    return;
   }
   for(const result of frame.getHitTestResults(source)){
    const pose=result.getPose(space);
    if(!pose||pose.transform.matrix[5]<.8)continue;
    latest=result;reticle.matrix.fromArray(pose.transform.matrix);reticle.matrixWorldNeedsUpdate=true;reticle.visible=true;break;
   }
  });
  session.addEventListener('select',event=>{
   if(events.zoomGesture())return;
   if(!placed&&latest){
    const id=++ticket,hit=latest;
    model.matrix.copy(reticle.matrix);model.matrixWorldNeedsUpdate=true;model.visible=true;placed=true;
    if(hit.createAnchor)hit.createAnchor().then(a=>{if(ticket===id)spaceAnchor=a;else a.delete();}).catch(()=>{});
    events.status('Maqueta colocada. Usa dos dedos para acercar y girar.');
   }else if(placed&&model.visible){
    const pose=event.frame.getPose(event.inputSource.targetRaySpace,space);
    if(!pose)return;
    const matrix=new T.Matrix4().fromArray(pose.transform.matrix);
    view.pick(null,new T.Vector3().setFromMatrixPosition(matrix),new T.Vector3(0,0,-1).transformDirection(matrix));
   }
  });
  overlay.addEventListener('beforexrselect',blockGesture);
  return {end:()=>session.end(),relocate};
 }catch(error){await session.end().catch(()=>{});throw xrFailure(error,phase);}
}

function timed(operation,ms,message){
 let timer;
 return Promise.race([operation,new Promise((_,reject)=>{
  timer=setTimeout(()=>reject(Error(message)),ms);
 })]).finally(()=>clearTimeout(timer));
}
async function markerLibrary(){
 const path='@ar-js-org/ar.js@3.4.8/three.js/build/ar-threex.mjs';
 const missing='No se pudo descargar el lector del marcador.';
 try{return await timed(import('https://cdn.jsdelivr.net/npm/'+path),10000,missing);}
 catch(_){return timed(import('https://unpkg.com/'+path),10000,missing);}
}
export async function useMarker(view,stage,events){
 const devices=navigator.mediaDevices;
 const stream=await devices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:640},height:{ideal:480}}}).catch(error=>{
  if(!['OverconstrainedError','ConstraintNotSatisfiedError'].includes(error.name))throw error;
  return devices.getUserMedia({audio:false,video:true});
 });
 const video=document.createElement('video');
 video.muted=true;video.defaultMuted=true;
 video.setAttribute('muted','');video.setAttribute('playsinline','');
 video.srcObject=stream;stage.prepend(video);
 let context,model,closed=false,phase='video';
 function end(){
  if(closed)return;
  closed=true;
  stream.getTracks().forEach(track=>track.stop());
  video.pause();video.srcObject=null;video.remove();
  view.setMode('3d');events.finished();
  context?.arController?.dispose?.();
 }
 try{
  await timed(video.play(),9500,'La cámara se abrió, pero no entregó imagen.');
  phase='library';
  const {ArToolkitContext,ArMarkerControls}=await markerLibrary();
  phase='tracking';
  const width=Math.min(events.lightweight?480:640,video.videoWidth||640);
  const height=Math.round(width*(video.videoHeight||480)/(video.videoWidth||640));
  context=new ArToolkitContext({cameraParametersUrl:new URL('./ar-camera.dat',import.meta.url).href,
   detectionMode:'mono',canvasWidth:width,canvasHeight:height,maxDetectionRate:20,imageSmoothingEnabled:true});
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('El seguimiento óptico no pudo iniciarse.')),12000);
   context.init(()=>{clearTimeout(timer);resolve();});
  });
  const markerCamera=new T.PerspectiveCamera();
  markerCamera.projectionMatrix.copy(context.getProjectionMatrix());
  markerCamera.projectionMatrixInverse.copy(markerCamera.projectionMatrix).invert();
  view.markerCamera(markerCamera);
  model=view.setMode('marker');
  new ArMarkerControls(context,model,{type:'pattern',size:.12,patternUrl:new URL('./ar-hiro.patt',import.meta.url).href,
   changeMatrixMode:'modelViewMatrix',smooth:true,smoothCount:5});
  let seen=false;
  events.status('Busca el marcador impreso con la cámara.');
  view.frame(()=>{
   if(video.readyState<2)return;
   context.update(video);
   if(model.visible===seen)return;
   seen=model.visible;
   events.status(seen?'Marcador detectado. Usa dos dedos para acercar y girar.':'Marcador fuera de cuadro. Vuelve a encuadrarlo.');
  });
  for(const track of stream.getTracks())track.addEventListener('ended',end,{once:true});
  return {end};
 }catch(error){end();throw xrFailure(error,phase);}
}
