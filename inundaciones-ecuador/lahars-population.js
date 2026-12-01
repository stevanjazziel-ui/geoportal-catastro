'use strict';
window.LaharPopulation=(()=>{
 const $=id=>document.getElementById(id);
 const n=(v,d=0)=>v==null?'No disponible':Number(v).toLocaleString('es-EC',{maximumFractionDigits:d});
 const intensity=['#ffd47b','#f2964c','#b9502e'];
 const severity=['#377b4a','#e3bc44','#e89138','#ca5d28','#b8323c'];
 const ranges=['5 a <50 cm','50 cm a <2 m','2 m o más'];
 const classes=['0 %','>0 a <30 %','30 a <60 %','60 a <90 %','90 a 100 %'];
 const populationColors=['#f6dd99','#f1ad59','#e17a47','#b84f38','#79362e'];
 const densityColors=['#b8ddd0','#7fc9b7','#4ba999','#317f7b','#22525c'];
 const names={instant:'Instantánea',cumulative:'Acumulada hasta el minuto',maximum:'Máxima de 150 minutos'};
 function element(tag,label){
  const item=document.createElement(tag);
  if(label!=null)item.textContent=label;
  return item;
 }
 function save(data,file,type){
  const url=URL.createObjectURL(data instanceof Blob?data:new Blob([data],{type}));
  const anchor=document.createElement('a');
  anchor.download=file;anchor.href=url;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
 }
 function worker(){
  const service=new Worker('lahars-population-worker.js?v=4'),queue=new Map();
  let sequence=0;
  service.onmessage=({data:{id,result,error}})=>{
   const job=queue.get(id);
   if(!job)return;
   queue.delete(id);
   if(error)job.reject(Error(error));else job.resolve(result);
  };
  service.onerror=()=>{
   for(const job of queue.values())job.reject(Error('El índice censal no pudo abrirse.'));
   queue.clear();
  };
  window.addEventListener('pagehide',()=>service.terminate(),{once:true});
  return (type,args)=>new Promise((resolve,reject)=>{
   const id=++sequence;
   queue.set(id,{resolve,reject});
   service.postMessage({id,type,args});
  });
 }
 function addMetric(list,label,value){
  const row=element('div');
  if(value==null)row.className='missing';
  row.append(element('dt',label),element('dd',value??'No disponible'));
  list.append(row);
 }
 function meterRow(label,value,max,color,action,selected=false){
  const button=element('button');
  button.type='button';
  button.setAttribute('aria-pressed',String(selected));
  const meter=element('meter');
  meter.max=max||1;meter.value=value;
  meter.style.accentColor=color;
  button.append(element('span',label),meter,element('strong',n(value)));
  button.onclick=action;
  return button;
 }
 function polygonParts(geometry){
  return geometry.type==='Polygon'?[geometry.coordinates]:geometry.type==='MultiPolygon'?geometry.coordinates:[];
 }
 function attach({C,viewer,scenario,proof,hierarchy,theme,focusBuilding,closeBuilding,redraw}){
  const panel=$('populationPanel'),tab=$('populationTab'),buildingTab=$('buildingTab');
  const scope=$('populationScope'),modeSelect=$('populationMode'),layerSelect=$('populationLayer');
  const selectedScenario=$('populationScenario'),selection=$('populationSelection');
  const censusLayer=new C.CustomDataSource('Exposición censal');
  const outlineLayer=new C.CustomDataSource('Selección censal');
  viewer.dataSources.add(censusLayer);viewer.dataSources.add(outlineLayer);
  const pointLayer=new C.CustomDataSource('Equipamientos municipales');
  viewer.dataSources.add(pointLayer);
  pointLayer.show=false;
  const layers=new Map();
  let roadLayer,renderedRoads,roadsOpacity;
  let requestData,data,current,active=false,frame=0,lastMaximum=false,generation=0;
  let mode='instant',scopedUnits=[],selected=null,band=null,buildingClass=null;
  let currentBuilding=-1;
  const query=new URLSearchParams(location.search);
  const requestedMode=query.get('modo');
  const desiredLayer=query.get('capa');
  if(Array.from(layerSelect.options).some(option=>option.value===desiredLayer))layerSelect.value=desiredLayer;
  selectedScenario.value=scenario;
  tab.disabled=false;
  function initial(){
   if(!requestData){
    const send=worker();
    requestData=Promise.resolve(proof()).then(value=>send('init',{proof:value,scenario})).then(result=>{
     data=result;
     scope.textContent=data.place+' · Censo 2022';
     return send;
    }).catch(error=>{
     $('populationStatus').textContent=error.message;
     $('populationData').hidden=true;
     throw error;
    });
   }
   return requestData;
  }
  function clearRoads(){
   if(roadLayer)viewer.scene.groundPrimitives.remove(roadLayer);
   roadLayer=renderedRoads=null;
   pointLayer.entities.removeAll();
   pointLayer.show=false;
  }
  function dry(){
   clearRoads();
   censusLayer.show=false;
   outlineLayer.entities.removeAll();
   layers.clear();censusLayer.entities.removeAll();
  }
  function switchTab(show){
   if(active===show)return;
   if(show&&!$('buildingAnalysis').hidden)closeBuilding();
   active=show;
   tab.setAttribute('aria-pressed',String(show));
   buildingTab.setAttribute('aria-pressed',String(!show));
   panel.hidden=!show;
   $('laharScenarioPanel').hidden=show||!$('buildingAnalysis').hidden;
   if(show){
    $('laharSidebar').scrollTop=0;
    if(requestedMode&&Object.hasOwn(names,requestedMode)&&!lastMaximum)mode=requestedMode;
    modeSelect.value=mode;
    if(layerSelect.value==='buildings'&&$('buildingSource').value==='cesium'){
     $('buildingSource').value='combined';$('buildingSource').dispatchEvent(new Event('change'));
    }
    void refresh();
   }else{
    dry();
    theme(null);
   }
   redraw();
  }
  tab.onclick=()=>switchTab(true);
  buildingTab.onclick=()=>switchTab(false);
  selectedScenario.onchange=()=>{
   const loc=new URL(location.href);
   for(const key of ['vista','rio','escenario','edificio'])loc.searchParams.delete(key);
   const choice=selectedScenario.value;
   loc.searchParams.set(choice==='both'?'vista':choice==='pita'?'rio':'escenario',choice==='both'?'conjunta':choice==='pita'?'pita':'espe');
   loc.searchParams.set('analisis','poblacion');
   loc.searchParams.set('instante',String(frame));
   if(lastMaximum)loc.searchParams.set('recorrido','1');else loc.searchParams.delete('recorrido');
   loc.searchParams.set('modo',mode);loc.searchParams.set('capa',layerSelect.value);
   location.assign(loc);
  };
  function move(index,maximum){
   if($('maximum').checked!==maximum){
    $('maximum').checked=maximum;$('maximum').dispatchEvent(new Event('change'));
   }
   if(!maximum){
    $('time').value=index;$('time').dispatchEvent(new Event('input'));
   }
  }
  modeSelect.onchange=()=>{
   mode=modeSelect.value;
   move(frame,mode==='maximum');
   void refresh();
  };
  layerSelect.onchange=()=>{
   band=buildingClass=null;
   if(layerSelect.value==='buildings'&&$('buildingSource').value==='cesium'){
    $('buildingSource').value='combined';$('buildingSource').dispatchEvent(new Event('change'));
   }
   render();
   redraw();
   if(layerSelect.value==='infrastructure')void refresh();
  };
  $('populationGeography').onchange=()=>{
   selected=null;render();
  };
  for(const id of ['populationLabels','populationExtrude','populationOpacity'])$(id).oninput=map;
  function calculateUnits(){
   const rows=new Map(current.rows.map(row=>[row[0],row]));
   return data.properties.map(([code,people,children,adults,seniors,ageMissing,housing,area,fallback,kind],i)=>{
    const row=rows.get(i);
    const bands=row?.slice(1,4)??[0,0,0],proportion=row?.[7]??0;
    return {id:code,kind,parts:[i],people,children,adults,seniors,ageMissing,housing,area,
     estimated:people==null?null:bands.reduce((a,b)=>a+b,0),bands,
     houses:housing==null?null:row?.[4]??0,wet:row?.[5]??0,
     reached:people==null?null:row?.[6]??0,fallback,proportion,
     first:row&&current.arrival[i]>=0?data.times[current.arrival[i]]:null};
   });
  }
  function groupSectors(units){
   const groups=new Map();
   for(const unit of units){
    const id=unit.id.slice(0,12);
    if(!groups.has(id)){
     groups.set(id,{id,parts:[],people:null,estimated:null,housing:null,children:null,adults:null,seniors:null,
      ageMissing:null,houses:null,reached:null,area:0,wet:0,bands:[0,0,0],first:null,fallback:false,missing:0,proportion:null});
    }
    const sector=groups.get(id);
    sector.parts.push(...unit.parts);
    for(const key of ['people','estimated','housing','houses','reached','area','wet']){
     if(unit[key]!=null)sector[key]=(sector[key]??0)+unit[key];
    }
    for(const key of ['children','adults','seniors','ageMissing']){
     if(unit[key]!=null)sector[key]=(sector[key]??0)+unit[key]*unit.proportion;
    }
    unit.bands.forEach((value,i)=>{sector.bands[i]+=value;});
    if(unit.first!=null)sector.first=Math.min(sector.first??Infinity,unit.first);
    sector.fallback ||= unit.fallback;
    sector.missing += Number(unit.people==null);
   }
   for(const [code,geometry] of Object.entries(data.sectors)){
    if(!groups.has(code))groups.set(code,{id:code,people:null,estimated:null,housing:null,houses:null,parts:[],
     area:0,wet:0,bands:[0,0,0],first:null,fallback:null,proportion:null});
    groups.get(code).geometry=geometry;
   }
   return Array.from(groups.values());
  }
  function selectUnit(unit,fly=true){
   selected=unit.id;
   detail(unit);
   map();
   if(fly)focusUnits([unit]);
  }
  function geometryParts(unit){
   return unit.geometry?polygonParts(unit.geometry):unit.parts.flatMap(i=>polygonParts(data.geometries[i]));
  }
  function positions(unit){
   return geometryParts(unit).flatMap(part=>part[0]);
  }
  function focusUnits(units){
   if(!units.length)return;
   const points=units.flatMap(positions);
   if(!points.length)return;
   const sphere=C.BoundingSphere.fromPoints(points.map(p=>C.Cartesian3.fromDegrees(...p)));
   const center=C.Cartographic.fromCartesian(sphere.center);
   const terrain=viewer.scene.globe.getHeight(center)??0;
   sphere.center=C.Cartesian3.fromRadians(center.longitude,center.latitude,terrain);
   viewer.camera.flyToBoundingSphere(sphere,{duration:.85,offset:new C.HeadingPitchRange(0,-.88,Math.max(650,sphere.radius*3.2))});
  }
  function detail(unit){
   selection.hidden=false;
   const close=element('button','Cerrar');
   close.onclick=()=>{selected=null;selection.hidden=true;map();};
   const fields=[
    ['Residentes de referencia',n(unit.people)],
    ['Expuestos por área residencial',n(unit.estimated,1)],
    ['Residentes en soporte alcanzado',n(unit.reached,1)],
    ['Viviendas particulares expuestas',n(unit.houses,1)],
    ['Primera detección',unit.first==null?'No disponible':n(unit.first/60)+' min'],
    ['Método',unit.fallback==null?'Sector sin estimación vinculada':unit.fallback?'Incluye prorrateo por área censal':'Área de huella residencial por pisos'],
   ];
   if(unit.children!=null){
    const share=unit.proportion??1;
    fields.splice(2,0,['Grupos etarios estimados',n(unit.children*share,1)+' menores de 15 · '+n(unit.adults*share,1)+' de 15 a 64 · '+n(unit.seniors*share,1)+' de 65 o más']);
   }
   selection.replaceChildren(close,element('strong',(unit.kind==='rural'?'Sector disperso · ':'')+unit.id),...fields.map(([key,value])=>{
    const line=element('p');
    line.append(element('b',key+' '),document.createTextNode(value));
    return line;
   }));
  }
  function styleUnit(unit,kind){
   const alpha=Number($('populationOpacity').value)/100;
   if(band!=null&&unit.bands[band]<=0)return null;
   if(kind==='census')return unit.people==null?C.Color.fromCssColorString('#a5a9a4').withAlpha(alpha*.6):
    C.Color.fromCssColorString(unit.wet>0?'#d09362':'#80a89d').withAlpha(alpha*.65);
   if(unit.wet<=0)return null;
   if(unit.estimated==null)return C.Color.fromCssColorString('#9a9c95').withAlpha(alpha);
   const density=kind==='density';
   const magnitude=density?unit.estimated/(unit.area/10000):band==null?unit.estimated:unit.bands[band];
   const limits=density?[1,5,20,50]:[1,10,50,100];
   const palette=density?densityColors:populationColors;
   return C.Color.fromCssColorString(palette[limits.filter(value=>magnitude>=value).length]).withAlpha(alpha);
  }
  function syncMap(entries,kind){
   const target=new Set(entries.map(([unit])=>unit.id));
   const opacity=Number($('populationOpacity').value)/100;
   const extrude=$('populationExtrude').checked&&kind!=='infrastructure';
   for(const [id,state] of layers){
    if(!target.has(id)||state.extrude!==extrude){
     for(const entity of state.polygons)censusLayer.entities.remove(entity);
     if(state.label)censusLayer.entities.remove(state.label);
     layers.delete(id);
    }
   }
   censusLayer.entities.suspendEvents();
   try{
    for(const [unit,color] of entries){
     let state=layers.get(unit.id);
     const height=extrude?Math.min(180,Math.max(0,unit.estimated??0)*.32):0;
     if(!state){
      const rows=geometryParts(unit);
      const polygons=rows.map(coordinates=>censusLayer.entities.add({
       properties:{censusUnit:unit.id},
       polygon:{hierarchy:hierarchy(coordinates),material:color,
        ...(extrude?{height:0,heightReference:C.HeightReference.RELATIVE_TO_GROUND,
         extrudedHeight:height,extrudedHeightReference:C.HeightReference.RELATIVE_TO_GROUND}:{})}
      }));
      let label;
      const points=positions(unit);
      if(points.length){
       const first=points[0];
       const box=points.reduce((b,p)=>[Math.min(b[0],p[0]),Math.min(b[1],p[1]),Math.max(b[2],p[0]),Math.max(b[3],p[1])],[...first,...first]);
       label=censusLayer.entities.add({position:C.Cartesian3.fromDegrees((box[0]+box[2])/2,(box[1]+box[3])/2,15),
        properties:{censusUnit:unit.id},label:{text:'',font:'bold 12px Arial',fillColor:C.Color.WHITE,
         style:C.LabelStyle.FILL_AND_OUTLINE,outlineColor:C.Color.fromCssColorString('#283633'),outlineWidth:3,
         heightReference:C.HeightReference.RELATIVE_TO_GROUND,
         distanceDisplayCondition:new C.DistanceDisplayCondition(0,kind==='census'?2700:4200)}});
      }
      state={polygons,label,extrude};
      layers.set(unit.id,state);
     }
     for(const entity of state.polygons){
      entity.polygon.material.color=color;
      if(extrude)entity.polygon.extrudedHeight=height;
     }
     if(state.label){
      state.label.show=$('populationLabels').checked&&unit.wet>0&&unit.estimated!==null&&unit.estimated>=1;
      state.label.label.text=n(unit.estimated)+' hab.';
      state.label.label.fillColor=C.Color.WHITE.withAlpha(Math.max(.65,opacity));
     }
    }
   }finally{censusLayer.entities.resumeEvents();}
  }
  function infrastructure(){
   const drawing=current.roadCoordinates;
   const opacity=Number($('populationOpacity').value)/100;
   if(!drawing||renderedRoads===drawing&&roadsOpacity===opacity)return;
   clearRoads();
   renderedRoads=drawing;roadsOpacity=opacity;
   const geometries=drawing.map(points=>new C.GeometryInstance({
    geometry:new C.GroundPolylineGeometry({positions:C.Cartesian3.fromDegreesArray(points.flat()),width:3}),
    attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromCssColorString('#f8a241').withAlpha(opacity))}
   }));
   if(geometries.length)roadLayer=viewer.scene.groundPrimitives.add(new C.GroundPolylinePrimitive({
    geometryInstances:geometries,appearance:new C.PolylineColorAppearance(),allowPicking:false
   }));
   for(const id of current.summary.pointIds){
    const [name,kind,position]=data.sites[id];
    const color=kind==='Salud'?'#0e6f69':'#69558c';
    pointLayer.entities.add({properties:{facilityName:name,facilityKind:kind},position:C.Cartesian3.fromDegrees(...position),
     point:{pixelSize:9,color:C.Color.fromCssColorString(color).withAlpha(Math.max(.50,opacity)),outlineColor:C.Color.WHITE,outlineWidth:2,
      heightReference:C.HeightReference.CLAMP_TO_GROUND,disableDepthTestDistance:2200}});
   }
   pointLayer.show=true;
  }
  function map(){
   if(!active||!current)return;
   const kind=layerSelect.value;
   const historic=kind==='people'||kind==='density'||kind==='census';
   $('populationLayerTools').hidden=!(historic||kind==='buildings'||kind==='infrastructure');
   for(const label of $('populationLayerTools').querySelectorAll('[data-units-only]'))label.hidden=!historic;
   censusLayer.show=historic;
   if(kind==='infrastructure')infrastructure();else if(renderedRoads)clearRoads();
   if(kind==='buildings'&&!$('buildings').checked){
    $('buildings').checked=true;$('buildings').dispatchEvent(new Event('change'));
   }
   if(historic)syncMap(scopedUnits.map(unit=>[unit,styleUnit(unit,kind)]).filter(([,color])=>color),kind);
   outlineLayer.entities.removeAll();
   const chosen=scopedUnits.find(u=>u.id===selected);
   if(chosen&&historic){
    for(const poly of geometryParts(chosen)){
     const line=poly[0].flatMap(p=>[p[0],p[1]]);
     outlineLayer.entities.add({polyline:{positions:C.Cartesian3.fromDegreesArray(line),clampToGround:true,width:3,
      material:C.Color.fromCssColorString('#fff0b4')}});
    }
   }
   theme(kind==='buildings'||kind==='infrastructure'?{
    mode,filter:buildingClass,opacity:Number($('populationOpacity').value)/100,facilitySlots:kind==='infrastructure'?data.critical.filter(f=>current.summary.facilities.includes(f.name)).flatMap(f=>f.slots):null
   }:null);
   const legend=$('populationLegend');
   const items={
    people:populationColors.map((color,i)=>[color,['<1','1–<10','10–<50','50–<100','100 o más'][i]+' hab.']),
    density:densityColors.map((color,i)=>[color,['<1','1–<5','5–<20','20–<50','50 o más'][i]+' hab./ha']),
    census:[['#80a89d','Con conteo'],['#d09362','Unidad alcanzada'],['#a5a9a4','Sin conteo vinculado']],
    buildings:severity.map((color,i)=>[color,classes[i]]),
    infrastructure:[['#b8323c','Huellas vinculadas'],['#f8a241','Eje vial alcanzado'],['#0e6f69','Salud'],['#69558c','Educación']]
   }[kind];
   legend.replaceChildren();
   legend.hidden=!items;
   if(items)for(const [color,name] of items){
    const key=element('span'),square=element('i');
    square.style.background=color;key.append(square,name);legend.append(key);
   }
   viewer.scene.requestRender();
  }
  function summary(){
   const value=current.summary;
   const measures=$('populationMetrics');
   measures.replaceChildren();
   const facilities=value.pointIds.map(id=>data.sites[id]);
   addMetric(measures,'Residentes potencialmente expuestos',n(value.people));
   addMetric(measures,'Viviendas particulares estimadas',n(value.housing));
   addMetric(measures,'Edificaciones expuestas',n(value.buildingBins.slice(1).reduce((a,b)=>a+b,0)));
   addMetric(measures,'Proporción de residentes vinculados',n(100*value.people/data.audit.linked,2)+' %');
   addMetric(measures,'Área en unidades censales',n(value.area/1e6,3)+' km²');
   addMetric(measures,'Residentes en edificios alcanzados',n(value.builtPeople));
   addMetric(measures,'Residentes expuestos en sectores dispersos',n(value.ruralPeople));
   addMetric(measures,'Residentes en unidades alcanzadas',n(value.total));
   addMetric(measures,'Primera detección en unidades',value.first==null?null:n(data.times[value.first]/60)+' min');
   addMetric(measures,'Centros de salud · ubicación oficial',n(facilities.filter(f=>f[1]==='Salud').length));
   addMetric(measures,'Centros educativos · ubicación oficial',n(facilities.filter(f=>f[1]!=='Salud').length));
   addMetric(measures,'Ejes viales municipales alcanzados',n(value.roadM/1000,2)+' km');
   $('populationStatus').textContent=names[mode]+(mode==='maximum'?'':' · '+n(data.times[frame]/60)+' min')+
    (value.unlinked?' · '+n(value.unlinked)+' manzanas alcanzadas sin conteo':'');
  }
  function charts(){
   const rank=$('populationRanking'),counts=$('populationBuildingBars');
   rank.className=counts.className='population-bars';
   rank.replaceChildren();
   const top=scopedUnits.filter(unit=>unit.estimated>0).sort((a,b)=>b.estimated-a.estimated).slice(0,6);
   for(const unit of top){
    rank.append(meterRow(unit.id,unit.estimated,top[0].estimated,'#ad6950',()=>{
     if(layerSelect.value==='simulation'||layerSelect.value==='buildings'||layerSelect.value==='infrastructure'){
      layerSelect.value='people';redraw();
     }
     selectUnit(unit);
    },selected===unit.id));
   }
   if(!top.length)rank.append(element('p','Sin estimación positiva para este periodo.'));
   const values=current.summary.bands,total=values.reduce((a,b)=>a+b,0);
   let end=0;
   $('populationDonut').style.background=total?'conic-gradient('+values.map((v,i)=>{
    const start=end;end+=v/total*100;return intensity[i]+' '+start+'% '+end+'%';
   }).join(',')+')':'#e9e8e0';
   $('populationBands').replaceChildren(...values.map((value,i)=>{
    const button=element('button'),key=element('i');
    button.type='button';button.className='population-band';
    button.setAttribute('aria-pressed',String(band===i));key.style.background=intensity[i];
    button.append(key,element('span',ranges[i]),element('strong',n(value,1)));
    button.onclick=()=>{
     band=band===i?null:i;
     layerSelect.value='people';
     if(band!=null)focusUnits(scopedUnits.filter(u=>u.bands[band]>0));
     render();redraw();
    };
    return button;
   }));
   const bins=current.summary.buildingBins;
   counts.replaceChildren(...bins.map((value,i)=>meterRow(classes[i],value,Math.max(...bins),severity[i],()=>{
    buildingClass=buildingClass===i?null:i;
    layerSelect.value='buildings';render();redraw();
    if(buildingClass!=null)focusBuilding();
   },buildingClass===i)));
  }
  function timeline(){
   const node=$('populationTimeline'),ns='http://www.w3.org/2000/svg';
   node.className='population-timeline';
   const chart=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'polyline');
   const dot=document.createElementNS(ns,'circle'), width=310,height=86;
   const values=current.chart,end=mode==='maximum'?values.length-1:frame;
   const shown=values.slice(0,end+1),max=Math.max(1,...shown);
   const x=i=>6+(width-12)*i/(values.length-1),y=value=>height-8-(height-16)*value/max;
   chart.setAttribute('viewBox','0 0 '+width+' '+height);
   chart.setAttribute('aria-label','Residentes estimados hasta el minuto mostrado');
   chart.setAttribute('role','img');
   path.setAttribute('points',shown.map((value,i)=>x(i)+','+y(value)).join(' '));
   path.setAttribute('fill','none');path.setAttribute('stroke','#a45e45');path.setAttribute('stroke-width','2.8');
   dot.setAttribute('cx',x(end));dot.setAttribute('cy',y(values[end]));dot.setAttribute('r','4');dot.setAttribute('fill','#75442f');
   chart.append(path,dot);
   const control=element('input');
   control.type='range';control.min=0;control.max=values.length-1;control.value=end;
   control.setAttribute('aria-label','Explorar exposición por minuto');
   control.onchange=()=>{
    if(mode==='maximum')mode='cumulative';
    modeSelect.value=mode;move(Number(control.value),false);
   };
   node.replaceChildren(chart,control,element('small',n(data.times[end]/60)+' min · '+n(values[end])+' residentes'));
  }
  function render(){
   if(!active||!current)return;
   const units=calculateUnits();
   scopedUnits=$('populationGeography').value==='sector'?groupSectors(units):units;
   const chosen=scopedUnits.find(unit=>unit.id===selected);
   if(chosen)detail(chosen);else selection.hidden=true;
   $('populationData').hidden=false;
   summary();charts();timeline();map();
  }
  async function refresh(){
   if(!active)return;
   const ticket=++generation;
   try{
    const send=await initial();
    if(ticket!==generation||!active)return;
    const result=await send('query',{scenario,mode,frame,includeRoads:layerSelect.value==='infrastructure'});
    if(ticket!==generation||!active)return;
    current=result;
    render();
   }catch(error){$('populationStatus').textContent=error.message;}
  }
  function exportRows(){
   return scopedUnits.filter(unit=>unit.wet>0).map(unit=>{
    const method=unit.proportion==null?'Agregado del soporte de sus manzanas':unit.fallback?'Prorrateo por superficie censal':'Área de huella residencial por pisos';
    const meta={codigo:unit.id,tipo_unidad:unit.kind??'sector_agrupado',escenario:scenario,modo:mode,minuto:mode==='maximum'?null:data.times[frame]/60,
     residentes_censo:unit.people,residentes_expuestos:unit.estimated,residentes_edificios_alcanzados:unit.reached,
     viviendas_expuestas:unit.houses,area_alcanzada_m2:unit.wet,primera_deteccion_min:unit.first==null?null:unit.first/60,
     personas_5_a_50_cm:unit.estimated==null?null:unit.bands[0],personas_50_a_200_cm:unit.estimated==null?null:unit.bands[1],personas_200_cm_o_mas:unit.estimated==null?null:unit.bands[2],
     metodo:method,fuente:data.source};
    const polygons=geometryParts(unit);
    const geometry=polygons.length===1?{type:'Polygon',coordinates:polygons[0]}:{type:'MultiPolygon',coordinates:polygons};
    return {type:'Feature',id:unit.id,geometry,properties:meta};
   });
  }
  $('populationDownload').onclick=event=>{
   const file=event.target.dataset.popFile;
   if(!file||!current)return;
   const stem='exposicion-'+scenario+'-'+mode+(mode==='maximum'?'':'-'+data.times[frame]/60+'min');
   if(file==='png'){
    const scene=viewer.scene;
    const remove=scene.postRender.addEventListener(()=>{
     remove();
     try{
      const canvas=document.createElement('canvas'),header=90;
      canvas.width=scene.canvas.width;canvas.height=scene.canvas.height+header;
      const g=canvas.getContext('2d');
      g.fillStyle='#f8f7f2';g.fillRect(0,0,canvas.width,header);
      g.drawImage(scene.canvas,0,header);
      g.fillStyle='#233c38';g.font='bold 16px Arial';
      g.fillText(layerSelect.selectedOptions[0].text,14,23,canvas.width-28);
      g.font='12px Arial';
      g.fillText(selectedScenario.selectedOptions[0].text+' · '+$('populationStatus').textContent,14,43,canvas.width-28);
      g.fillText('INEC CPV 2022 · GAD Rumiñahui · Escenarios Kestrel',14,61,canvas.width-28);
      const legend=Array.from($('populationLegend').querySelectorAll('span'),e=>e.textContent).join('  ·  ');
      if(legend)g.fillText(legend,14,78,canvas.width-28);
      canvas.toBlob(blob=>{
       if(blob)save(blob,stem+'.png','image/png');
       else $('populationStatus').textContent='No se pudo capturar el mapa.';
      },'image/png');
     }catch(error){$('populationStatus').textContent='No se pudo capturar el mapa. '+error.message;}
    });
    scene.requestRender();
    return;
   }
   const features=exportRows();
   if(file==='geojson')save(JSON.stringify({type:'FeatureCollection',features,
    procedencia:{censo:data.source,modelos:data.proof}}),stem+'.geojson','application/geo+json');
   else{
    const quote=value=>'"'+String(value??'').replace(/"/g,'""')+'"';
    const headers=Object.keys(features[0]?.properties??{codigo:0,escenario:0,modo:0,minuto:0,residentes_expuestos:0});
    const table=[headers.map(quote).join(','),...features.map(({properties})=>headers.map(key=>quote(properties[key])).join(','))];
    save('\ufeff'+table.join('\r\n')+'\r\n',stem+'.csv','text/csv;charset=utf-8');
   }
  };
  return {
   time(index,maximum){
    frame=index;
    if(maximum!==lastMaximum){
     lastMaximum=maximum;
     if(maximum)mode='maximum';else if(mode==='maximum')mode='instant';
     modeSelect.value=mode;
    }
    void refresh();
   },
   open(){switchTab(true);},
   openBuilding(){switchTab(false);},
   showsSimulation(){return !active||layerSelect.value==='simulation';},
   pick(id){
    const facility=id?.properties?.facilityName?.getValue();
    if(active&&facility){
     selected=null;
     selection.hidden=false;
     selection.replaceChildren(element('strong',facility),element('p',id.properties.facilityKind.getValue()+' · Punto del inventario municipal alcanzado.'));
     return true;
    }
    const code=id?.properties?.censusUnit?.getValue();
    const unit=active&&code?scopedUnits.find(u=>u.id===code):null;
    if(!unit)return false;
    selectUnit(unit,false);
    return true;
   },
   async building(slot){
    currentBuilding=slot;
    for(const id of ['buildingCensusCode','buildingCensusUse','buildingCensusFloors','buildingCensusResidents','buildingCensusMethod'])$(id).textContent='—';
    let row;
    try{row=await (await initial())('building',{slot});}catch{}
    if(slot!==currentBuilding)return;
    $('buildingCensusCode').textContent=row?.census.join(', ')||'No disponible';
    $('buildingCensusUse').textContent=row?.use||'No disponible';
    $('buildingCensusFloors').textContent=n(row?.floors);
    $('buildingCensusResidents').textContent=n(row?.inhabitants,1)+(row?.partial?' (parcial)':'');
    $('buildingCensusMethod').textContent=row?.inhabitants!=null?'Área de huella residencial por pisos':'Sin estimación individual';
   }
  };
 }
 return {attach};
})();
