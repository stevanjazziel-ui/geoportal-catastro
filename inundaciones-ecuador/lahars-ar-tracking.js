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

export async function useMarker(view,stage,events){
 const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:640},height:{ideal:480}}});
 const video=document.createElement('video');
 video.muted=true;video.playsInline=true;video.srcObject=stream;stage.prepend(video);
 let context,model;
 function end(){
  stream.getTracks().forEach(track=>track.stop());video.remove();
  context?.arController?.dispose?.();
  view.setMode('3d');events.finished();
 }
 try{
  const [library]=await Promise.all([import('https://cdn.jsdelivr.net/npm/@ar-js-org/ar.js@3.4.8/three.js/build/ar-threex.mjs'),video.play()]);
  const {ArToolkitContext,ArMarkerControls}=library;
  context=new ArToolkitContext({cameraParametersUrl:new URL('./ar-camera.dat',import.meta.url).href,
   detectionMode:'mono',canvasWidth:640,canvasHeight:480,maxDetectionRate:24,imageSmoothingEnabled:true});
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
 }catch(error){end();throw error;}
}
