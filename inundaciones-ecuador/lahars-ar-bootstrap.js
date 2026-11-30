(function(){
 const status=document.getElementById('status');
 const start=document.getElementById('arBootstrap');
 const legacy=!(HTMLScriptElement.supports&&HTMLScriptElement.supports('importmap'));
 let fallback=false;
 function failed(){
  status.textContent='Este navegador no pudo preparar la maqueta. Abre el enlace directamente en Safari o Chrome. También puedes consultar el mapa de referencia.';
  document.getElementById('arBrowserHelp').open=true;
 }
 function moduleTag(type){
  const module=document.createElement('script');
  module.type=type;
  module.src=new URL(start.dataset.entry,location.href).href;
  module.onerror=failed;
  document.body.appendChild(module);
 }
 if(!legacy){moduleTag('module');return;}
 const map=document.createElement('script');
 map.type='importmap-shim';
 map.textContent=document.getElementById('laharARImports').textContent;
 document.head.appendChild(map);
 function loadShim(src){
  const shim=document.createElement('script');
  shim.src=src;
  shim.onload=()=>moduleTag('module-shim');
  shim.onerror=()=>{
   if(fallback){failed();return;}
   fallback=true;
   loadShim('https://unpkg.com/es-module-shims@1.10.0/dist/es-module-shims.js');
  };
  document.head.appendChild(shim);
 }
 loadShim('https://cdn.jsdelivr.net/npm/es-module-shims@1.10.0/dist/es-module-shims.js');
})();
