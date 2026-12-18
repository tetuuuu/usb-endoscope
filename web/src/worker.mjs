import {JpegStream} from './protocol.mjs';
let busy=false,latest=null,renderPending=false,requireRenderAck=false;
let stats={frames:0,decoded:0,decodeErrors:0,dropped:0,sequenceMissing:0,incompleteFrames:0,decodeQueueDropped:0,invalidJpeg:0,ringResets:0,width:0,height:0};
const parser=new JpegStream(frame=>{stats.frames++;stats.ringResets=parser.ringResets;if(latest){stats.dropped++;stats.decodeQueueDropped++;}latest=frame;decode();},(reason,n=1)=>{stats.dropped+=n;stats.ringResets=parser.ringResets;if(reason==='sequence')stats.sequenceMissing+=n;else if(reason==='incomplete')stats.incompleteFrames+=n;else stats.invalidJpeg+=n;},flags=>postMessage({type:'flags',flags}));
async function decode(){
  if(busy||renderPending||!latest)return;
  busy=true;const frame=latest;latest=null;
  try{
    const bitmap=await createImageBitmap(new Blob([frame],{type:'image/jpeg'}));
    stats.decoded++;stats.width=bitmap.width;stats.height=bitmap.height;stats.ringResets=parser.ringResets;
    renderPending=requireRenderAck;postMessage({type:'frame',bitmap,stats:{...stats}},[bitmap]);
  }catch(e){stats.decodeErrors++;stats.ringResets=parser.ringResets;postMessage({type:'decode-error',error:String(e),stats:{...stats}});}
  finally{busy=false;if(latest)decode();}
}
onmessage=e=>{if(e.data.type==='init'){requireRenderAck=true;}else if(e.data.type==='data'){parser.feed(new Uint8Array(e.data.buffer));stats.ringResets=parser.ringResets;postMessage({type:'ack'});}else if(e.data.type==='rendered'){renderPending=false;decode();}};
