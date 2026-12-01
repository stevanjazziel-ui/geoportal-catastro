'use strict';

window.LaharExposure=(()=>{
 const $=id=>document.getElementById(id);
 const number=(v,d=1)=>v==null?'No disponible':new Intl.NumberFormat('es-EC',{maximumFractionDigits:d}).format(v);
 const pct=v=>v==null?'—':number(v)+' %';
 const unit=(v,s,d=1)=>v==null?'No disponible':number(v,d)+' '+s;
 const names={pita:'Pita · terreno municipal',santa:'Santa Clara · corrida inicial',both:'Ambos recorridos'};
 const method='Intersección de huellas con celdas Kestrel en WGS 84 / UTM 17S. El área colectiva es la unión de huellas por celda.';
 const limitations='Geometría de huellas, sin cálculo de vulnerabilidad o daño. Máximo instantáneo y velocidad muestreados. Llegada y duración estimadas con los estados guardados. La unión usa el mayor espesor, sin interacción física entre corridas.';
 const validThreshold=n=>Number.isInteger(n)&&n>=5&&n<=65534;
 const validCuts=a=>a.length===3&&a.every((v,i)=>Number.isInteger(v)&&v>(a[i-1]||0)&&v<100);

 function download(name,data,type){
  const url=URL.createObjectURL(new Blob([data],{type}));
  const link=document.createElement('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
 }

 function chart(canvas,times,series,frame,all){
  const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  g.fillStyle='#fff';g.fillRect(0,0,w,h);
  const x0=65,x1=w-25,y0=h-36,y1=23;
  const x=i=>x0+(x1-x0)*i/(times.length-1);
  const y=value=>y0-(y0-y1)*value/100;
  g.font='17px Arial';g.fillStyle='#506059';g.strokeStyle='#e0e5dd';g.lineWidth=1;
  [0,25,50,75,100].forEach(t=>{
   g.fillText(t+' %',7,y(t)+6);
   g.beginPath();g.moveTo(x0,y(t));g.lineTo(x1,y(t));g.stroke();
  });
  [0,30,60,90,120,150].forEach((t,i)=>g.fillText(t+(i===5?' min':''),x0+(x1-x0)*t/150-(i===5?46:14),h-12));
  if(!series)return;
  if(!all){
   g.strokeStyle='#79877c';
   g.setLineDash([5,5]);
   g.beginPath();g.moveTo(x(frame),y1);g.lineTo(x(frame),y0);g.stroke();
   g.setLineDash([]);
  }
  for(const [values,color] of [[series.cumulative,'#246760'],[series.instant,'#ad453a']]){
   g.strokeStyle=color;g.lineWidth=3;g.beginPath();
   values.forEach((v,i)=>{if(i)g.lineTo(x(i),y(v));else g.moveTo(x(0),y(v));});
   g.stroke();
  }
 }

 function roofSurfaces(record){
  const rings=record.parts?.map(p=>p.ring)||record.roof?.map(p=>p[0])||[];
  return rings.map(ring=>{
   const [x,y,z]=ring[0];
   const scale=1e5;
   const vectors=ring.slice(1).map(p=>[(p[0]-x)*scale,(p[1]-y)*scale,p[2]-z]);
   const a=vectors.find(p=>Math.hypot(p[0],p[1])>.00001);
   const b=a&&vectors.find(p=>Math.abs(a[0]*p[1]-a[1]*p[0])>.00001);
   if(!b)return {ring,z:()=>record.anchor+z};
   const determinant=a[0]*b[1]-a[1]*b[0];
   const dx=(a[2]*b[1]-b[2]*a[1])/determinant;
   const dy=(a[0]*b[2]-b[0]*a[2])/determinant;
   const low=Math.min(...ring.map(x=>x[2])),high=Math.max(...ring.map(x=>x[2]));
   return {ring,z:(lng,lat)=>record.anchor+Math.max(low,Math.min(high,z+scale*((lng-x)*dx+(lat-y)*dy)))};
  });
 }

 function contains(ring,x,y){
  let hit=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
   const [ax,ay]=ring[i],[bx,by]=ring[j];
   if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)hit=!hit;
  }
  return hit;
 }

 function miniView(options,record,create){
  const {C,provider,elevation,cells,cellState}=options;
  const mini=new C.Viewer('exposureMini',{
   baseLayer:new C.ImageryLayer(window.EcuadorImagery.fallback(C)),terrainProvider:provider,
   baseLayerPicker:false,geocoder:false,timeline:false,animation:false,homeButton:false,
   sceneModePicker:false,navigationHelpButton:false,fullscreenButton:false,infoBox:false,
   selectionIndicator:false,scene3DOnly:true,skyBox:false,requestRenderMode:true,
   msaaSamples:4,contextOptions:{webgl:{preserveDrawingBuffer:true}}
  });
  try{
   mini.scene.globe.depthTestAgainstTerrain=true;
   mini.scene.globe.baseColor=C.Color.fromCssColorString('#59604f');
   mini.scene.backgroundColor=C.Color.fromCssColorString('#4b5650');
   mini.scene.fog.enabled=false;
   mini.scene.skyAtmosphere.show=false;
   mini.scene.postProcessStages.fxaa.enabled=true;
   const imagery=mini.imageryLayers.get(0);
   imagery.saturation=.82;
   imagery.contrast=1.04;
   mini.scene.primitives.add(create(record));
   const [w,s,e,n]=record.bounds;
   const lon=(w+e)/2,lat=(s+n)/2;
   const ground=elevation(lon,lat),height=Math.max(1,record.top-ground);
   const size=Math.max(9,Math.hypot((e-w)*111320*Math.cos(C.Math.toRadians(lat)),(n-s)*111130),height);
   const center=C.Cartesian3.fromDegrees(lon,lat,(record.base+record.top)/2);
   const corners=[];
   for(const x of [w,e])for(const y of [s,n])for(const z of [record.base,record.top]){
    const point=C.Cartesian3.fromDegrees(x,y,z);
    corners.push(C.Cartesian3.subtract(point,center,new C.Cartesian3()));
   }
   const polygons=record.geometry.type==='MultiPolygon'?record.geometry.coordinates:[record.geometry.coordinates];
   const shade=LaharVisual.buildingShadows(polygons.map(([outline])=>({outline,height})));
   if(shade){
    const image=LaharVisual.canvasProvider(C,shade.canvas,C.Rectangle.fromDegrees(...shade.bbox));
    mini.imageryLayers.addImageryProvider(image);
   }
   mini.scene.screenSpaceCameraController.minimumZoomDistance=Math.max(4,size*.25);
   const extent=Math.max(.00062,(size+25)/111100);
   const data=cells(),local=[];
   for(let i=0;i<data.length/12;i++){
    const j=i*12;
    if(Math.abs((data[j]+data[j+6])/2-lon)>extent||Math.abs((data[j+1]+data[j+7])/2-lat)>extent)continue;
    const ring=[0,3,6,9].map(k=>[data[j+k],data[j+k+1],elevation(data[j+k],data[j+k+1])]);
    local.push({i,ring});
   }
   const surfaces=roofSurfaces(record);
   let water,highlight;
   function orientation(top){
    mini.resize();
    const camera=mini.camera;
    const pose=new C.HeadingPitchRange(C.Math.toRadians(top?0:43),C.Math.toRadians(top?-90:-33),Math.max(14,size*1.65));
    camera.lookAt(center,pose);
    const halfHeight=Math.tan(camera.frustum.fovy/2);
    const halfWidth=halfHeight*camera.frustum.aspectRatio;
    const dot=C.Cartesian3.dot;
    if(halfWidth>0&&halfHeight>0){
     pose.range=Math.max(14,...corners.map(v=>
      Math.max(Math.abs(dot(v,camera.rightWC))/halfWidth,Math.abs(dot(v,camera.upWC))/halfHeight)/.78
       -dot(v,camera.directionWC)));
     camera.lookAt(center,pose);
    }
    mini.scene.requestRender();
   }
   function polygon(rings,at,color){
    const positions=ring=>C.Cartesian3.fromDegreesArrayHeights(ring.flatMap(([x,y,z])=>[x,y,at(x,y,z)]));
    const outer=positions(rings[0]);
    const holes=rings.slice(1).map(r=>new C.PolygonHierarchy(positions(r)));
    if(outer.length<3)return null;
    return new C.GeometryInstance({
     geometry:new C.PolygonGeometry({polygonHierarchy:new C.PolygonHierarchy(outer,holes),
      perPositionHeight:true,vertexFormat:C.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT}),
     attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(color)}
    });
   }
   function layer(shapes){
    if(!shapes.length)return null;
    return mini.scene.primitives.add(new C.Primitive({geometryInstances:shapes,
     appearance:new C.PerInstanceColorAppearance({flat:true,translucent:true}),
     asynchronous:false,allowPicking:false}));
   }
   function update(detail,threshold){
    if(water)mini.scene.primitives.remove(water);
    if(highlight)mini.scene.primitives.remove(highlight);
    water=layer(local.flatMap(({i,ring})=>{
     const v=cellState(i);
     if(!v||v.depth<threshold)return [];
     const color=C.Color.fromBytes(...v.color.slice(0,3),127);
     const instance=polygon([ring],(x,y,z)=>z+Math.max(.11,v.vertical/100)+.04,color);
     return instance?[instance]:[];
    }));
    highlight=layer(detail.exposed.flatMap(rings=>{
     const adjusted=rings.map(r=>r.slice(0,-1));
     const at=(lon,lat)=>{
      const surface=surfaces.find(r=>contains(r.ring,lon,lat));
      return (surface?surface.z(lon,lat):record.top)+.18;
     };
     const instance=polygon(adjusted,at,C.Color.fromBytes(203,29,38,148));
     return instance?[instance]:[];
    }));
    mini.scene.requestRender();
   }
   orientation(false);
   return {
    orientation,update,
    zoom:f=>{mini.camera.zoomIn(C.Cartesian3.distance(mini.camera.positionWC,center)*f);mini.scene.requestRender();},
    resize:()=>{mini.resize();mini.scene.requestRender();},
    capture:()=>{mini.render();return mini.scene.canvas;},
    destroy:()=>mini.destroy()
   };
  }catch(error){mini.destroy();throw error;}
 }

 function attach(options){
  const {viewer,C,scenario,elevation}=options;
  const pane=$('buildingAnalysis'),normal=$('laharScenarioPanel'),sidebar=$('laharSidebar');
  const stats=$('exposureStats'),theme=$('exposureTheme'),form=$('exposureSettings');
  const params=new URLSearchParams(location.search);
  const requested=params.get('edificio');
  const exportButtons=Array.from(document.querySelectorAll('[data-exposure-file]'));
  const links=['switchJoint','switchPita','switchSantaClara'].map(id=>$(id));
  const cutInputs=[1,2,3].map(i=>$('exposureCut'+i));
  const defaultCuts=[30,60,90];
  const urlThreshold=Number(params.get('espesor'));
  const urlCuts=(params.get('cortes')||'').split('-').map(Number);
  let records,appearances,create,proof,selected,mini,info,pointing,initial,miniTried;
  let threshold=validThreshold(urlThreshold)?urlThreshold:5,cuts=validCuts(urlCuts)?urlCuts:defaultCuts;
  let frame=0,all=false,latest,snapshot,populationTheme,focusTheme=false;
  let pending=false,refreshing=false,exporting=false,rebuilding=false;
  let service,sequence=0;
  const messages=new Map();
  function send(type,args){
   if(!service){
    service=new Worker('lahars-exposure-worker.js?v=5');
    service.onmessage=({data:message})=>{
     const entry=messages.get(message.id);
     messages.delete(message.id);
     if(!entry)return;
     if(message.error)entry.reject(new Error(message.error));else entry.resolve(message.result);
    };
    service.onerror=()=>{
     for(const entry of messages.values())entry.reject(new Error('No se pudo ejecutar el análisis de exposición.'));
     messages.clear();
    };
   }
   return new Promise((resolve,reject)=>{
    const id=++sequence;
    messages.set(id,{resolve,reject});
    service.postMessage({id,type,args});
   });
  }

  function ready(){
   if(!initial){
    initial=send('init',{proof}).then(async result=>{
     info=result;
     await send('configure',{scenario,threshold,cuts});
     return result;
    }).catch(error=>{initial=null;throw error;});
   }
   return initial;
  }
  function tag(){
   return all?'Todo el recorrido · acumulada':'Instantánea · '+number(info.times[frame]/60,0)+' min';
  }
  function thresholds(){
   return ['0 %','Más de 0 a menos de '+cuts[0]+' %',cuts[0]+' a menos de '+cuts[1]+' %',
    cuts[1]+' a menos de '+cuts[2]+' %',cuts[2]+' a 100 %'];
  }
  function flags(buttonList,disabled){
   for(const element of buttonList)element.disabled=disabled;
  }
  function buttons(scope){
   return exportButtons.filter(button=>button.dataset.exposureScope===scope);
  }
  function clearTheme(){
   for(const appearance of appearances||[])appearance.material.uniforms.exposureEnabled=0;
   $('exposureLegend').hidden=true;
   viewer.scene.requestRender();
  }
  function themeCanvas(categories){
   const c=document.createElement('canvas');
   c.width=256;c.height=Math.ceil(categories.length/256);
   const g=c.getContext('2d'),image=g.createImageData(c.width,c.height);
   const colors=info.colors.map(color=>color.slice(1).match(/../g).map(x=>parseInt(x,16)));
   categories.forEach((value,i)=>{
    if(value)image.data.set([...colors[value-1],Math.round(255*(populationTheme?.opacity??1))],i*4);
   });
   g.putImageData(image,0,0);
   return c;
  }
  function listCategory(container,bins){
   const labels=thresholds();
   container.replaceChildren(...labels.map((label,i)=>{
    const row=document.createElement(bins?'li':'span');
    const icon=document.createElement('i');
    icon.style.background=info.colors[i];
    row.append(icon,label);
    if(bins){
     const count=document.createElement('strong');count.textContent=number(bins[i],0);row.append(count);
    }
    return row;
   }));
  }
  function paintTheme(status){
   if((!theme.checked&&!populationTheme)||!status.categories){clearTheme();return;}
   const image=themeCanvas(status.categories);
   for(const a of appearances){
    a.material.uniforms.exposureImage=image;
    a.material.uniforms.exposureEnabled=1;
   }
   const legend=$('exposureLegend');
   if(!populationTheme)listCategory(legend);
   legend.hidden=Boolean(populationTheme);
   if(focusTheme&&status.representative!=null){
    focusTheme=false;
    const record=records?.get(status.representative);
    if(record)centered(record);
   }
   viewer.scene.requestRender();
  }

  function centered(record){
   const [w,s,e,n]=record.bounds,lon=(w+e)/2,lat=(s+n)/2;
   const center=C.Cartesian3.fromDegrees(lon,lat,elevation(lon,lat));
   const radius=Math.max(14,Math.hypot(e-w,n-s)*65000,record.top-record.base);
   viewer.camera.flyToBoundingSphere(new C.BoundingSphere(center,radius),{
    duration:1.0,offset:new C.HeadingPitchRange(0,C.Math.toRadians(-48),Math.max(110,radius*4))
   });
  }
  function statsCard(result){
   snapshot=result;
   $('exposureStatsData').hidden=false;
   $('exposureStatsMode').textContent=tag()+' · umbral '+threshold+' cm. '+names[scenario]+'.';
   $('exposureStatsStatus').textContent=result.uncovered?
    number(result.uncovered,0)+' fuera del dominio del modelo.':'Inventario de huellas del visor.';
   $('exposureCount').textContent=number(result.count,0);
   $('exposureCountWet').textContent=number(result.exposed,0)+' ('+pct(result.count?result.exposed/result.count*100:0)+')';
   $('exposureArea').textContent=unit(result.m2,'m²');
   listCategory($('exposureCategoryCounts'),result.bins);
   const list=$('exposureTop');
   list.replaceChildren(...result.top.map(v=>{
    const button=document.createElement('button');button.type='button';
    button.textContent=(v.name||v.id)+' · '+pct(v.pct)+' · '+unit(v.area,'m²');
    button.addEventListener('click',()=>{if(select(v.slot))centered(records.get(v.slot));});
    return button;
   }));
   if(!result.top.length)list.textContent='Sin edificaciones expuestas en este estado.';
   const critical=$('exposureCritical');
   critical.replaceChildren();
   for(const item of result.critical){
    const row=document.createElement('p');
    const button=document.createElement('button');button.type='button';button.textContent=item.name;
    button.addEventListener('click',()=>{if(select(item.slot))centered(records.get(item.slot));});
    const official=document.createElement('a');official.href=item.official;official.textContent='Fuente oficial';
    const osm=document.createElement('a');osm.href=item.osm;osm.textContent='Huella © OpenStreetMap';
    row.append(button,' '+number(item.exposed,0)+' bloques expuestos · ',official,' · ',osm);
    critical.append(row);
   }
   const note=document.createElement('p');
   note.className='small';
   note.textContent=result.critical.length?'Equipamientos expuestos entre '+info.facilities.length+' cotejados.':
    info.facilities.length?'Sin exposición entre '+info.facilities.length+' equipamientos cotejados en este estado.':
     'Sin equipamientos vinculados a huellas verificadas en el inventario.';
   critical.append(note);
   flags(buttons('all'),exporting);
  }

  function detailsCard(detail){
   latest=detail;
   const v=detail.shownPct;
   $('exposurePct').textContent=pct(v);
   $('exposureProgress').value=v??0;
   $('exposureMode').textContent=tag()+' · umbral '+threshold+' cm';
   $('exposureTotal').textContent=unit(detail.totalM2,'m²');
   $('exposureWet').textContent=unit(detail.shownM2,'m²');
   $('exposureDry').textContent=unit(detail.unexposedM2,'m²');
   $('exposureDepthLabel').textContent=all?'Espesor máximo del recorrido':'Espesor máximo en este minuto';
   $('exposureDepth').textContent=unit(detail.maxDepthM,'m',2);
   $('exposureSpeed').textContent=unit(detail.maxSpeedMS,'m/s',2);
   $('exposureArrival').textContent=!detail.covered?'No disponible':detail.arrival?
    (detail.arrival[0]===detail.arrival[1]?unit(detail.arrival[0]/60,'min'):detail.arrival.map(n=>number(n/60)).join('–')+' min'):
    detail.accumulatedM2>0?'Entre estados, minuto no disponible':'Sin detección al umbral';
   $('exposureDuration').textContent=unit(detail.durationS==null?null:detail.durationS/60,'min');
   $('exposureInstant').textContent=pct(detail.instantPct);
   $('exposureMax').textContent=pct(detail.maxPct);
   $('exposureAccumLabel').textContent=all?'Alcance en los 150 min':'Acumulada hasta este minuto';
   $('exposureAccum').textContent=pct(detail.accumulatedPct);
   const record=records.get(detail.slot);
   $('exposureSource').textContent=record.description;
   $('exposureStatus').textContent=detail.covered?'':'La huella se encuentra fuera del dominio cubierto por el modelo.';
   chart($('exposureChart'),info.times,detail.series,frame,all);
   flags(buttons('single'),exporting);
   if(!miniTried&&!$('exposureBody').hidden){
    miniTried=true;
    try{
     mini=miniView(options,record,create);
     $('exposureMiniStatus').textContent='Rojo · proyección de la huella expuesta sobre la cubierta.';
    }catch(_){$('exposureMiniStatus').textContent='La vista 3D individual no pudo iniciar en este dispositivo.';}
    flags([$('exposureView'),$('exposureZoomIn'),$('exposureZoomOut'),$('exposureReset')],!mini);
   }
   $('exposureImage').disabled=!mini;
   mini?.update(detail,threshold);
  }

  function failure(error){
   if(selected!=null)$('exposureStatus').textContent=error.message;
   $('exposureStatsStatus').textContent=error.message;
   $('exposureSettingsStatus').textContent=error.message;
   if(theme.checked){theme.checked=false;clearTheme();}
  }
  async function refresh(){
   pending=true;
   if(!proof||refreshing||rebuilding)return;
   refreshing=true;
   try{
    while(pending&&!rebuilding&&(selected!=null||populationTheme||theme.checked||stats.open)){
     pending=false;
     await ready();
     const slot=selected,t=frame,event=all,config=populationTheme,style=Boolean(config)||theme.checked,visible=!config&&stats.open;
     const base={frame:t,all:event};
     const [detail,status]=await Promise.all([
      slot==null?null:send('details',{...base,slot}),
      style||visible?send('snapshot',{...base,theme:style,stats:visible,config}):null
     ]);
     if(rebuilding||slot!==selected||t!==frame||event!==all||config!==populationTheme){pending=true;continue;}
     if(detail)detailsCard(detail);
     if(status&&style===(Boolean(populationTheme)||theme.checked))paintTheme(status);
     if(status&&visible&&stats.open)statsCard(status);
    }
   }catch(error){failure(error);}
   finally{refreshing=false;}
  }

  function remember(){
   const url=new URL(location.href);
   const selections={edificio:selected==null?null:records.get(selected).key,
    instante:selected==null?null:String(frame),recorrido:selected==null?null:all?'1':'0',
    espesor:threshold===5?null:String(threshold),cortes:cuts.join('-')===defaultCuts.join('-')?null:cuts.join('-')};
   for(const [key,value] of Object.entries(selections)){
    if(value==null)url.searchParams.delete(key);else url.searchParams.set(key,value);
   }
   if(url.href!==location.href)history.replaceState(history.state,'',url.href);
   for(const link of links){
    const target=new URL(link.href);
    for(const [key,value] of Object.entries(selections)){
     if(value==null)target.searchParams.delete(key);else target.searchParams.set(key,value);
    }
    link.href=target.href;
   }
  }
  function close(){
   selected=null;latest=null;
   if(mini){mini.destroy();mini=null;}
   pane.hidden=true;normal.hidden=false;
   sidebar.classList.remove('exposure-open');
   remember();
   if(pointing?.isConnected)pointing.focus({preventScroll:true});
  }
  function select(slot){
   const record=records?.get(slot);
   if(!record)return false;
   if(slot===selected){void refresh();return true;}
   pointing=document.activeElement;
   selected=slot;latest=null;
   $('exposureStatus').textContent='Calculando la exposición…';
   $('exposureId').textContent=record.name?record.name+' · '+record.key:record.key;
   for(const id of ['exposurePct','exposureTotal','exposureWet','exposureDry','exposureDepth','exposureArrival',
    'exposureDuration','exposureSpeed','exposureInstant','exposureMax','exposureAccum'])$(id).textContent='—';
   $('exposureMode').textContent='';$('exposureProgress').value=0;
   flags(buttons('single'),true);
   $('exposureImage').disabled=true;
   normal.hidden=true;pane.hidden=false;
   sidebar.classList.add('exposure-open');
   sidebar.scrollTop=0;
   $('exposureBody').hidden=false;
   $('exposureCollapse').setAttribute('aria-expanded','true');
   $('exposureCollapse').textContent='Minimizar';
   $('exposureView').setAttribute('aria-pressed','false');
   $('exposureView').textContent='Vista superior';
   if(mini){mini.destroy();mini=null;}
   miniTried=false;
   $('exposureMiniStatus').textContent='Preparando la vista 3D…';
   flags([$('exposureView'),$('exposureZoomIn'),$('exposureZoomOut'),$('exposureReset')],true);
   $('exposureHeading').focus({preventScroll:true});
   remember();
   options.onSelected?.(slot);
   void refresh();
   return true;
  }

  function context(scope,f,a){
   const sourceModels=info.sources.filter((_,i)=>scenario==='both'||i===(scenario==='santa'?1:0));
   return {scenario:names[scenario],mode:a?'acumulada':'instantánea',time:a?null:info.times[f],threshold,
    resolution:info.resolution,cadence:info.times[1]-info.times[0],crs:'EPSG:'+info.crs,cuts,
    sources:sourceModels,method,limits:limitations,scope,periodS:info.times.at(-1),equipamientosCotejados:info.facilities,
    collectiveUniqueM2:scope==='all'?snapshot?.m2??null:null};
  }
  async function exportFile(button){
   if(exporting)return;
   const scope=button.dataset.exposureScope;
   if(scope==='single'&&selected==null)return;
   const status=scope==='single'?$('exposureStatus'):$('exposureStatsStatus');
   const config=context(scope,frame,all);
   exporting=true;
   flags(exportButtons,true);
   status.textContent='Preparando descarga…';
   let worker;
   try{
    const format=button.dataset.exposureFile;
    const requested={slot:scope==='single'?selected:null,frame,all};
    if(scope==='all'){
     const sameTime=await send('snapshot',{frame:requested.frame,all:requested.all,theme:false,stats:true});
     config.collectiveUniqueM2=sameTime.m2;
    }
    const rows=(await send('report',requested)).map(result=>({
     result,geometry:format==='csv'?null:records.get(result.slot)?.geometry
    }));
    worker=new Worker('lahars-exposure-export.js?v=2');
    const data=await new Promise((resolve,reject)=>{
     worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.data);
     worker.onerror=()=>reject(Error('No se pudo preparar la descarga.'));
     worker.postMessage({rows,format,info:config});
    });
    const type={csv:'text/csv;charset=utf-8',geojson:'application/geo+json',gpkg:'application/geopackage+sqlite3'};
    const name=scope==='single'?rows[0].result.id:scenario;
    download('exposicion-'+name+'.'+format,data,type[format]);
    status.textContent='Archivo preparado.';
   }catch(error){status.textContent=error.message;}
   finally{
    worker?.terminate();exporting=false;
    flags(buttons('single'),!latest);flags(buttons('all'),!snapshot);
   }
  }
  function capture(){
   if(!latest||!mini)return;
   const image=mini.capture();
   const imageHeight=Math.round(692*image.height/image.width);
   const top=112+imageHeight;
   const canvas=document.createElement('canvas');
   canvas.width=740;canvas.height=top+485;
   const g=canvas.getContext('2d');
   g.fillStyle='#f8f7f2';g.fillRect(0,0,canvas.width,canvas.height);
   g.fillStyle='#233c38';g.font='bold 30px Arial';g.fillText('Análisis de edificación',24,47);
   g.font='19px Arial';g.fillText($('exposureId').textContent,24,77,680);
   g.drawImage(image,24,95,692,imageHeight);
   g.font='bold 36px Arial';g.fillText(pct(latest.shownPct)+' de la huella',24,top+45);
   g.font='18px Arial';g.fillText($('exposureMode').textContent,24,top+77);
   Array.from($('exposureMeasurements').children).forEach((row,i)=>{
    g.fillText(row.querySelector('dt').textContent+' · '+row.querySelector('dd').textContent,24,top+115+i*28);
   });
   g.fillText(names[scenario]+' · cuadrícula de '+info.resolution+' m',24,top+363,685);
   g.fillText('Rojo · proyección de la huella expuesta sobre la cubierta.',24,top+393,685);
   g.fillText('Exposición geométrica. El cálculo no estima daños estructurales.',24,top+423,685);
   g.fillStyle='#65746c';g.font='14px Arial';
   g.fillText('Imagen © Esri y proveedores · CesiumJS · Huellas del visor de Sangolquí',24,top+454,685);
   const id=latest.id;
   canvas.toBlob(blob=>{if(blob)download('exposicion-'+id+'.png',blob,'image/png');});
  }

  $('exposureBack').addEventListener('click',close);
  $('exposureCollapse').addEventListener('click',()=>{
   const body=$('exposureBody'),button=$('exposureCollapse');
   body.hidden=!body.hidden;
   button.textContent=body.hidden?'Ampliar':'Minimizar';
   button.setAttribute('aria-expanded',String(!body.hidden));
   if(!body.hidden){requestAnimationFrame(()=>mini?.resize());void refresh();}
  });
  matchMedia('(max-width: 760px)').addEventListener('change',({matches})=>{
   if(!matches&&$('exposureBody').hidden)$('exposureCollapse').click();
   else requestAnimationFrame(()=>mini?.resize());
  });
  $('exposureView').addEventListener('click',()=>{
   const button=$('exposureView'),next=button.getAttribute('aria-pressed')!=='true';
   button.setAttribute('aria-pressed',String(next));button.textContent=next?'Vista 3D':'Vista superior';
   mini?.orientation(next);
  });
  $('exposureZoomIn').addEventListener('click',()=>mini?.zoom(.18));
  $('exposureZoomOut').addEventListener('click',()=>mini?.zoom(-.22));
  $('exposureReset').addEventListener('click',()=>{
   mini?.orientation($('exposureView').getAttribute('aria-pressed')==='true');
  });
  $('exposureImage').addEventListener('click',capture);
  pane.addEventListener('keydown',event=>{if(event.key==='Escape')close();});
  theme.addEventListener('change',()=>{
   if(theme.checked)void refresh();else clearTheme();
  });
  $('exposureThreshold').value=threshold;
  cutInputs.forEach((input,i)=>{input.value=cuts[i];});
  stats.addEventListener('toggle',()=>{if(stats.open)void refresh();});
  for(const button of exportButtons)button.addEventListener('click',()=>void exportFile(button));
  form.addEventListener('submit',async event=>{
   event.preventDefault();
   const next=Number($('exposureThreshold').value),ordered=cutInputs.map(input=>Number(input.value));
   const status=$('exposureSettingsStatus');
   if(!proof||rebuilding)return;
   if(!validThreshold(next)||!validCuts(ordered)){
    status.textContent='Usa un espesor de al menos 5 cm y tres cortes crecientes menores que 100.';return;
   }
   rebuilding=true;
   status.textContent='Aplicando el umbral…';
   try{
    await ready();
    await send('configure',{scenario,threshold:next,cuts:ordered});
    threshold=next;cuts=ordered;
    remember();
    status.textContent='Parámetros aplicados.';
   }catch(error){status.textContent=error.message;}
   finally{rebuilding=false;void refresh();}
  });
  document.getElementById('buildingSource').addEventListener('change',event=>{
   if(event.target.value==='cesium'){
    if(theme.checked){theme.checked=false;clearTheme();}
    theme.disabled=true;
   }else theme.disabled=!records;
  });
  window.addEventListener('pagehide',()=>{if(mini)mini.destroy();service?.terminate();},{once:true});
  return {
   register(bySlot,styles,preview,provenance){
    records=bySlot;appearances=styles;create=preview;proof=provenance;
    theme.disabled=false;
    form.querySelector('button').disabled=false;
    if(requested){
     const row=Array.from(records.values()).find(item=>item.key===requested);
     if(row&&select(row.slot))centered(row);
    }
    remember();
    if(stats.open||populationTheme)void refresh();
   },
   select,close,
   populationTheme(config){
    if(JSON.stringify(config)===JSON.stringify(populationTheme))return;
    populationTheme=config;
    if(!config){focusTheme=false;if(!theme.checked)clearTheme();}
    void refresh();
   },
   focusTheme(){focusTheme=true;void refresh();},
   redrawMini(){mini?.resize();},
   time(value,maximum){
    frame=value;all=maximum;
    if(selected!=null)remember();
    if(selected!=null||populationTheme||theme.checked||stats.open)void refresh();
   },
   unavailableCesium(){
    if(selected!=null)close();
    $('exposureStatsStatus').textContent='La selección directa de Cesium no contiene una huella cotejada. Usa Municipio y complementos para consultar la exposición.';
   }
  };
 }
 return {attach};
})();
