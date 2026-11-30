let library;
export async function showPortalQR(url){
 const dialog=document.getElementById('qrDialog'), link=document.getElementById('qrLink'), host=document.getElementById('qrCode');
 link.href=url;
 host.textContent='Preparando código QR…';
 if(!dialog.open)dialog.showModal();
 try{
  library??=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
   script.onload=()=>resolve(window.qrcode);
   script.onerror=()=>reject(Error('No se pudo generar el código QR.'));
   document.head.append(script);
  });
  const create=await library, code=create(0,'M');
  code.addData(url);code.make();
  const image=new Image();image.src=code.createDataURL(6,24);image.alt='Código QR para abrir esta vista';image.width=224;image.height=224;
  host.replaceChildren(image);
 }catch(error){library=null;host.textContent=error.message;}
}
