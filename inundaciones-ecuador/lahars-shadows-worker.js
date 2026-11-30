'use strict';

importScripts('lahars-visual.js?v=5');

self.onmessage=({data:footprints})=>{
 const {canvas,bbox}=LaharVisual.buildingShadows(footprints);
 const image=canvas.transferToImageBitmap();
 self.postMessage({image,bbox},[image]);
};
