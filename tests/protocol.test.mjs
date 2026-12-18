import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {JpegStream} from '../web/src/protocol.mjs';
function packet(payload,id=0,tag=[0,0,0,0],flags=0){const b=new Uint8Array(12+payload.length);b.set([170,187,7,(b.length-5)&255,(b.length-5)>>8,id,0,flags,...tag]);b.set(payload,12);return b;}
function concat(...parts){const b=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){b.set(p,i);i+=p.length;}return b;}
function jpeg(...data){return [255,216,255,218,0,2,...data,255,217];}
test('all USB fragmentation sizes preserve multiple frames and split JPEG markers',()=>{
  const source=concat(packet([255],0),packet([216,255,218,0,2,1,2,255],0),packet([217],0),packet(jpeg(3),1));
  for(let size=1;size<=source.length;size++){
    const frames=[];const p=new JpegStream(f=>frames.push([...f]));
    for(let i=0;i<source.length;i+=size)p.feed(source.subarray(i,i+size));
    assert.deepEqual(frames,[jpeg(1,2),jpeg(3)],`chunk ${size}`);
  }
});
test('incomplete frame discarded on frame counter change and wrap',()=>{
  const frames=[],drops=[];const p=new JpegStream(f=>frames.push([...f]),(...v)=>drops.push(v));
  p.feed(concat(packet([255,216,255,218,0,2,8],255),packet(jpeg(4),0)));
  assert.equal(frames.length,1);assert.deepEqual(frames[0],jpeg(4));assert.deepEqual(drops,[['incomplete']]);
});
test('marker lookalikes inside APP metadata never terminate JPEG',()=>{
  const frames=[];const p=new JpegStream(f=>frames.push([...f]));
  const jpg=[255,216,255,225,0,8,255,217,255,216,7,8,255,218,0,2,1,255,0,2,255,208,3,255,217];
  for(const value of concat(Uint8Array.of(4,5,170,187,7,0,0),packet(jpg)))p.feed(Uint8Array.of(value));
  assert.deepEqual(frames,[jpg]);
});
test('4-slot auxiliary ring tag rotation tracks non-cyclic camera resets',()=>{
  const slots=[[0xb0,0xaf,0xaf,0x3d],[0x66,0x01,0x15,0xb4],[0x60,0x33,0x30,0x25],[0x22,0xff,0x24,0xe8]];
  const frames=[],drops=[];const p=new JpegStream(f=>frames.push([...f]),(...v)=>drops.push(v));
  p.feed(concat(
    packet(jpeg(1),0,slots[0]),packet(jpeg(2),1,slots[1]),packet(jpeg(3),2,slots[2]),packet(jpeg(4),3,slots[3]),
    packet(jpeg(5),4,slots[0]),packet(jpeg(6),5,slots[1]),
    // Simulate camera 1.5s watchdog resetting ring back to slot 0 and jumping +10 frames
    packet(jpeg(7),15,slots[0]),packet(jpeg(8),15,slots[1])
  ));
  assert.equal(frames.length,8);
  assert.equal(p.ringResets,1);
  assert.deepEqual(drops,[['sequence',9]]);
});
test('serialized JpegStream class works inside self-contained Blob worker context',()=>{
  const messages=[];
  const ctx=vm.createContext({
    Uint8Array,Blob:class{constructor(parts){this.parts=parts;}},
    createImageBitmap:async blob=>({width:640,height:480,size:blob.parts[0].length}),
    postMessage:(msg)=>messages.push(msg),
    onmessage:null
  });
  const src=`${JpegStream.toString()}\n(()=>{
let busy=false,latest=null,renderPending=false,requireRenderAck=false;
let stats={frames:0,decoded:0,decodeErrors:0,dropped:0,sequenceMissing:0,incompleteFrames:0,decodeQueueDropped:0,invalidJpeg:0,ringResets:0,width:0,height:0};
const parser=new JpegStream(frame=>{stats.frames++;stats.ringResets=parser.ringResets;if(latest){stats.dropped++;stats.decodeQueueDropped++;}latest=frame;decode();},(reason,n=1)=>{stats.dropped+=n;stats.ringResets=parser.ringResets;if(reason==='sequence')stats.sequenceMissing+=n;else if(reason==='incomplete')stats.incompleteFrames+=n;else stats.invalidJpeg+=n;});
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
})();`;
  vm.runInContext(src,ctx);
  ctx.onmessage({data:{type:'init'}});
  const pkt=packet(jpeg(9,10),0);
  ctx.onmessage({data:{type:'data',buffer:pkt.buffer}});
  assert.equal(messages[0].type,'ack');
});
test('hardware shutter flag transitions emit onFlags only on state change',()=>{
  const seen=[];
  const p=new JpegStream(()=>{},()=>{},f=>seen.push(f));
  p.feed(concat(packet(jpeg(1),0,[0,0,0,0],0),packet(jpeg(2),1,[0,0,0,0],2),packet(jpeg(3),2,[0,0,0,0],2),packet(jpeg(4),3,[0,0,0,0],0)));
  assert.deepEqual(seen,[2,0]);
});
