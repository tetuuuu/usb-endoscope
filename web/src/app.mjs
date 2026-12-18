import {JpegStream} from './protocol.mjs';
const $=id=>document.getElementById(id);
const canvas=$('canvas'),ctx=canvas.getContext('2d',{alpha:false}),screenEl=$('screen');
const MFI_PROBE=Uint8Array.of(0xff,0x55,0xff,0x55,0xee,0x10),CMD_START=Uint8Array.of(187,170,5,0,0),CMD_STOP=Uint8Array.of(187,170,8,0,0);
const MODE_LABELS={'iap-drain':'推奨 (iAP EP0x82吸出し)',minimal:'従来 (Interface 1のみ)',iap:'比較 (iAPプローブ+待受)','iap-echo':'比較 (iAPエコー)','ep1-wake':'比較 (EP0x01 Wake)'};
const IS_WINDOWS=/\bWindows\b/i.test(navigator.userAgent||'');

let device=null,worker=null,workerBlobUrl=null,running=false,frozen=false,pump=null,iapPump=null,iapActive=false,bitmap=null,wakeLock=null;
let rotation=0,panX=0,panY=0,prevHwButton=false;
let recorder=null,recorded=[],recordStream=null,receiveAck=null,recordTimer=null,recordStartedAt=0,fallbackTimer=null,toastTimer=null;
let stats={},bytes=0,transferErrors=0,timeouts=0,t0=0,lastBytes=0,lastDecoded=0,lastTick=0,fps=0,throughput=0,closing=null,session=0;
let activeInitMode='iap-drain',iapState='未接続',iapClaimed=false,iapProbeSent=false,iapPacketsIn=0,iapBytesIn=0,iapPacketsOut=0,firstIapResolve=null;
let pauseCount=0,maxPauseMs=0,lastPauseMs=0,pauseSamples=[];
const logs=[];

if(window.innerWidth>=1060)$('diagDetails').open=true;

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const toHex=u8=>[...u8].map(b=>b.toString(16).padStart(2,'0')).join(' ');
function log(stage,data={}){logs.push({time:new Date().toISOString(),stage,...data});if(logs.length>4000)logs.shift();}
function showToast(text,ms=1800){
  const el=$('toast');if(!el)return;
  el.textContent=text;el.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{el.hidden=true;},ms);
}
function fail(e){
  const msg=e?.message||String(e||'不明なエラー');
  $('error').textContent=msg;
  $('status').dataset.state='error';
  log('error',{error:msg});
}
function status(s,state){
  const el=$('status');
  el.textContent=s;
  if(state)el.dataset.state=state;
  else if(s==='未接続')el.dataset.state='idle';
  else if(frozen)el.dataset.state='frozen';
  else if(running&&stats.decoded>0)el.dataset.state='live';
  else el.dataset.state='connecting';
  log('status',{value:s});
}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function stamp(){return new Date().toISOString().replace(/[:.]/g,'-');}
function formatDuration(sec){const s=Math.max(0,Math.floor(sec));return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;}

async function acquireWakeLock(){
  if(!navigator.wakeLock||wakeLock)return;
  try{wakeLock=await navigator.wakeLock.request('screen');wakeLock.addEventListener('release',()=>{wakeLock=null;});}catch{}
}
async function releaseWakeLock(){
  if(!wakeLock)return;
  try{await wakeLock.release();}catch{}
  wakeLock=null;
}

function createDecodeWorker(){
  // Same-origin Blob worker avoids self-signed HTTPS module-worker certificate blocks on LAN while staying zero-dependency.
  if(!workerBlobUrl){
    const source=`${JpegStream.toString()}\n(()=>{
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
})();`;
    workerBlobUrl=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  }
  return new Worker(workerBlobUrl);
}

function clampPan(w,h,z){
  if(z<=1.001){panX=0;panY=0;return;}
  const maxX=(w*(z-1))/2,maxY=(h*(z-1))/2;
  panX=Math.max(-maxX,Math.min(maxX,panX));
  panY=Math.max(-maxY,Math.min(maxY,panY));
}
function updateZoomUi(){
  const z=Number($('zoom').value)||1;
  $('zoomValue').textContent=`${z.toFixed(1)}×`;
  $('brightnessValue').textContent=`${$('brightness').value}%`;
  $('contrastValue').textContent=`${$('contrast').value}%`;
  const badge=$('zoomBadge');
  if(z>1.01||panX!==0||panY!==0){
    badge.textContent=`${z.toFixed(1)}× リセット`;
    badge.hidden=false;
    screenEl.classList.add('is-zoomed');
  }else{
    badge.hidden=true;
    screenEl.classList.remove('is-zoomed');
  }
}
function draw(){
  updateZoomUi();
  if(!bitmap)return;
  const swap=rotation%180!==0,w=swap?bitmap.height:bitmap.width,h=swap?bitmap.width:bitmap.height;
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const z=Number($('zoom').value)||1;
  clampPan(w,h,z);
  const br=Number($('brightness').value)||100,ct=Number($('contrast').value)||100;
  ctx.save();
  ctx.fillStyle='#000';
  ctx.fillRect(0,0,w,h);
  ctx.filter=(br!==100||ct!==100)?`brightness(${br}%) contrast(${ct}%)`:'none';
  ctx.translate(w/2+panX,h/2+panY);
  ctx.rotate(rotation*Math.PI/180);
  ctx.scale(($('flipX').checked?-1:1)*z,($('flipY').checked?-1:1)*z);
  ctx.drawImage(bitmap,-bitmap.width/2,-bitmap.height/2);
  ctx.restore();
}
function setZoom(nextZoom){
  const clamped=Math.min(4,Math.max(1,Math.round(nextZoom*10)/10));
  $('zoom').value=String(clamped);
  if(clamped<=1){panX=0;panY=0;}
  draw();
}
function resetView(){
  $('zoom').value='1';$('brightness').value='100';$('contrast').value='100';
  $('flipX').checked=false;$('flipY').checked=false;
  panX=0;panY=0;
  if(!recorder||recorder.state!=='recording')rotation=0;
  draw();
  showToast('表示補正をリセットしました');
}
function triggerSnapshot(source='ui'){
  if(!bitmap)return;
  const flash=$('shutterFlash');
  flash.classList.add('active');
  requestAnimationFrame(()=>requestAnimationFrame(()=>flash.classList.remove('active')));
  canvas.toBlob(b=>{
    if(!b)return;
    const filename=`dearsee-${stamp()}.png`;
    download(b,filename);
    log('snapshot',{source,filename});
    showToast(source==='button'?'本体ボタンで静止画を保存しました':'静止画を保存しました');
  },'image/png');
}
function setFrozen(next){
  frozen=Boolean(next&&running&&bitmap);
  $('freeze').classList.toggle('is-active',frozen);
  $('freeze').setAttribute('aria-pressed',String(frozen));
  $('freezeLabel').textContent=frozen?'再開':'一時停止';
  $('freezeBadge').hidden=!frozen;
  if(running)status(frozen?'一時停止中':(iapClaimed?'接続中 · JPEG + iAP':'接続中 · JPEG'),frozen?'frozen':'live');
}

// Touch pinch-zoom, 1-finger pan, mouse-wheel zoom, mouse-drag pan, and double-tap reset
const pointers=new Map();
let pinchStartDist=0,pinchStartZoom=1,dragLast=null,lastTapAt=0;
screenEl.addEventListener('pointerdown',e=>{
  if(e.target.closest('button'))return;
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  screenEl.setPointerCapture?.(e.pointerId);
  if(pointers.size===2){
    const [a,b]=[...pointers.values()];
    pinchStartDist=Math.hypot(a.x-b.x,a.y-b.y);
    pinchStartZoom=Number($('zoom').value)||1;
    dragLast=null;
  }else if(pointers.size===1){
    const now=performance.now();
    if(now-lastTapAt<280&&(Number($('zoom').value)>1.01||panX!==0||panY!==0)){
      setZoom(1);showToast('ズームをリセットしました');lastTapAt=0;return;
    }
    lastTapAt=now;
    dragLast={x:e.clientX,y:e.clientY};
    if(Number($('zoom').value)>1.01)screenEl.classList.add('is-panning');
  }
});
screenEl.addEventListener('pointermove',e=>{
  if(!pointers.has(e.pointerId))return;
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===2&&pinchStartDist>10){
    const [a,b]=[...pointers.values()];
    const dist=Math.hypot(a.x-b.x,a.y-b.y);
    setZoom(pinchStartZoom*(dist/pinchStartDist));
  }else if(pointers.size===1&&dragLast&&bitmap&&Number($('zoom').value)>1.01){
    const rect=canvas.getBoundingClientRect();
    if(rect.width>0&&rect.height>0){
      panX+=(e.clientX-dragLast.x)*(canvas.width/rect.width);
      panY+=(e.clientY-dragLast.y)*(canvas.height/rect.height);
      dragLast={x:e.clientX,y:e.clientY};
      draw();
    }
  }
});
function endPointer(e){
  pointers.delete(e.pointerId);
  if(pointers.size<2)pinchStartDist=0;
  if(pointers.size===1){const [p]=[...pointers.values()];dragLast={x:p.x,y:p.y};}
  else{dragLast=null;screenEl.classList.remove('is-panning');}
}
screenEl.addEventListener('pointerup',endPointer);
screenEl.addEventListener('pointercancel',endPointer);
screenEl.addEventListener('wheel',e=>{
  if(!bitmap)return;
  e.preventDefault();
  const z=Number($('zoom').value)||1;
  setZoom(z+(e.deltaY<0?0.2:-0.2));
},{passive:false});

async function iapReadLoop(token,echo){
  let lastEcho=0;
  while(iapActive&&token===session&&device?.opened){
    try{
      const r=await device.transferIn(2,512);
      if(!iapActive||token!==session)break;
      if(r.status!=='ok'){log('iap-in-status',{status:r.status});break;}
      if(r.data?.byteLength){
        const data=new Uint8Array(r.data.buffer,r.data.byteOffset,r.data.byteLength);
        iapPacketsIn++;iapBytesIn+=data.byteLength;
        log('iap-in',{length:data.byteLength,hex:toHex(data.subarray(0,32))});
        firstIapResolve?.(data);firstIapResolve=null;
        if(echo&&iapProbeSent&&data.length===6&&data[0]===0xff&&data[1]===0x55&&data[4]===0xee&&data[5]===0x10){
          const now=performance.now();
          if(now-lastEcho>=200){
            lastEcho=now;
            const w=await Promise.race([device.transferOut(2,MFI_PROBE).catch(error=>({error})),sleep(500)]);
            if(w?.status==='ok'){iapPacketsOut++;log('iap-echo-out',{hex:toHex(MFI_PROBE)});}
            else if(w?.error)log('iap-echo-error',{error:String(w.error)});
          }
        }
      }
    }catch(e){
      if(iapActive&&token===session)log('iap-in-end',{error:String(e)});
      break;
    }
  }
}
async function setupIapInterface(token,mode){
  const iapIntf=device.configuration.interfaces.find(i=>i.interfaceNumber===0),iapAlt=iapIntf?.alternates.find(a=>a.alternateSetting===0);
  const valid=Boolean(iapAlt&&iapAlt.interfaceClass===0xff&&iapAlt.interfaceSubclass===0xf0&&iapAlt.interfaceProtocol===0x00&&iapAlt.endpoints.some(e=>e.direction==='in'&&e.endpointNumber===2&&e.type==='bulk')&&iapAlt.endpoints.some(e=>e.direction==='out'&&e.endpointNumber===2&&e.type==='bulk'));
  if(!valid){iapState='記述子不一致（スキップ）';log('iap-skip',{reason:'descriptor-mismatch'});return;}
  const claimRes=await Promise.race([device.claimInterface(0).then(()=>({ok:true}),error=>({error})),sleep(700).then(()=>({timeout:true}))]);
  if(!claimRes?.ok){
    iapState=claimRes?.timeout?'Claim応答なし（スキップ）':(IS_WINDOWS?'WinUSB未割当（スキップ）':'未割当（スキップ）');
    log('iap-unavailable',{isWindows:IS_WINDOWS,result:claimRes?.timeout?'timeout':String(claimRes?.error)});
    return;
  }
  iapClaimed=true;iapActive=true;iapState='EP0x82吸出し中';log('iap-claimed',{interface:0,mode});
  const firstPacket=new Promise(resolve=>{firstIapResolve=resolve;});
  iapPump=iapReadLoop(token,mode==='iap-echo');
  await Promise.race([firstPacket,sleep(200)]);
  firstIapResolve=null;
  if(mode==='iap-drain'||token!==session||!device?.opened)return;
  const w=await Promise.race([device.transferOut(2,MFI_PROBE).catch(error=>({error})),sleep(600)]);
  if(w?.status==='ok'){
    iapPacketsOut++;iapProbeSent=true;
    iapState=mode==='iap-echo'?'有効（エコー待受）':'有効（プローブ済・待受）';
    log('iap-probe-out',{endpoint:'0x02',hex:toHex(MFI_PROBE)});
    await sleep(60);
  }else{
    iapState='EP0x82待受のみ（OUT未完了）';
    log('iap-probe-skip',{result:w?.error?String(w.error):(w?.status||'timeout')});
  }
}
async function fallbackToMinimalIfSilent(token){
  if(!running||token!==session||bytes>0||activeInitMode==='minimal'||!device?.opened)return;
  const prevLabel=MODE_LABELS[activeInitMode]||activeInitMode;
  log('init-fallback',{from:activeInitMode,reason:'no-video-bytes-2s'});
  iapActive=false;
  if(iapClaimed){
    try{await Promise.race([device.releaseInterface(0),sleep(400)]);}catch(e){log('iap-release-error',{error:String(e)});}
    iapClaimed=false;iapState='無応答のため解除';
  }
  if(!running||token!==session||!device?.opened)return;
  try{
    activeInitMode='minimal';
    await device.transferOut(1,CMD_START);
    log('fallback-start',{hex:'bb aa 05 00 00'});
    $('error').textContent=`${prevLabel} では2秒間映像データが来なかったため、最小開始へ自動切替しました。`;
  }catch(e){log('fallback-error',{error:String(e)});}
}
async function readLoop(token){
  let lastData=performance.now(),hasChunk=false;
  const depth=8;
  const submit=()=>device.transferIn(1,0x4400).then(r=>({r}),error=>({error}));
  const queue=Array.from({length:depth},submit);
  while(running&&token===session){
    const timer=setTimeout(()=>{if(running&&token===session&&performance.now()-lastData>=8000){timeouts++;fail(new Error('8秒間受信できません。切断後、再接続してください。'));void disconnect();}},8100);
    try{
      const result=await queue.shift();
      if(!running||token!==session)break;
      if(result.error)throw result.error;
      const r=result.r;queue.push(submit());
      if(r.status!=='ok')throw new Error(`Bulk IN: ${r.status}`);
      if(r.data?.byteLength){
        const now=performance.now();
        if(hasChunk){
          const gapMs=now-lastData;
          if(gapMs>150){
            pauseCount++;if(gapMs>maxPauseMs)maxPauseMs=gapMs;lastPauseMs=gapMs;
            const sample={t:Number(((now-t0)/1000).toFixed(3)),gapMs:Number(gapMs.toFixed(1))};
            if(pauseSamples.length<200)pauseSamples.push(sample);
            log('rx-pause',sample);
          }
        }
        hasChunk=true;lastData=now;bytes+=r.data.byteLength;
        const buffer=r.data.buffer.slice(r.data.byteOffset,r.data.byteOffset+r.data.byteLength);
        await new Promise(resolve=>{receiveAck=resolve;worker.postMessage({type:'data',buffer},[buffer]);});
      }
    }catch(e){if(running){transferErrors++;fail(e);queueMicrotask(()=>void disconnect());}break;}
    finally{clearTimeout(timer);}
  }
}
async function connect(){
  $('connect').disabled=true;$('connectHero').disabled=true;$('initMode').disabled=true;$('error').textContent='';
  if(closing)await closing;
  try{
    if(!isSecureContext)throw new Error('WebUSBにはHTTPS（またはlocalhost）が必要です。');
    if(!navigator.usb)throw new Error('このブラウザではWebUSBを利用できません。Android版Chrome、またはWindows版Chrome / Edgeで開いてください。');
    activeInitMode=$('initMode').value||'iap-drain';
    status('デバイス選択中...','connecting');
    device=await navigator.usb.requestDevice({filters:[{vendorId:0x2ce3,productId:0x3828}]});
    status('オープン中...','connecting');
    await device.open();
    const token=++session;
    stats={frames:0,decoded:0,decodeErrors:0,dropped:0,ringResets:0};bytes=0;transferErrors=0;timeouts=0;lastBytes=0;lastDecoded=0;fps=0;throughput=0;
    iapState='未使用';iapClaimed=false;iapProbeSent=false;iapPacketsIn=0;iapBytesIn=0;iapPacketsOut=0;firstIapResolve=null;
    pauseCount=0;maxPauseMs=0;lastPauseMs=0;pauseSamples=[];prevHwButton=false;setFrozen(false);
    if(!device.configuration)await device.selectConfiguration(1);
    const intf=device.configuration.interfaces.find(i=>i.interfaceNumber===1),alt=intf?.alternates.find(a=>a.alternateSetting===1);
    log('opened',{initMode:activeInitMode,isWindows:IS_WINDOWS,bcdDevice:[device.deviceVersionMajor,device.deviceVersionMinor,device.deviceVersionSubminor],alt1:alt?{class:alt.interfaceClass,subclass:alt.interfaceSubclass,protocol:alt.interfaceProtocol,name:alt.interfaceName}:null});
    if(!alt||!alt.endpoints.some(e=>e.direction==='in'&&e.endpointNumber===1&&e.type==='bulk')||!alt.endpoints.some(e=>e.direction==='out'&&e.endpointNumber===1&&e.type==='bulk'))throw new Error('この機器のEndpoint構成は検証済みのJPEG型と異なります。自動コマンド送信を停止しました。');
    if(activeInitMode==='iap-drain'||activeInitMode==='iap'||activeInitMode==='iap-echo'){
      status('iAP確認中...','connecting');
      await setupIapInterface(token,activeInitMode);
    }
    status('Interface 1 設定中...','connecting');
    await device.claimInterface(1);log('claimed',{interface:1});await device.selectAlternateInterface(1,1);log('alternate',{value:1});
    t0=lastTick=performance.now();worker=createDecodeWorker();worker.postMessage({type:'init'});
    worker.onmessage=e=>{
      const m=e.data;
      if(m.type==='ack'){receiveAck?.();receiveAck=null;return;}
      if(!running){m.bitmap?.close();return;}
      if(m.type==='flags'){
        const pressed=Boolean(m.flags&0x02);
        if(pressed&&!prevHwButton&&$('hwShutter')?.checked)triggerSnapshot('button');
        prevHwButton=pressed;
        return;
      }
      if(m.stats)stats=m.stats;
      if(m.type==='frame'){
        if(frozen){m.bitmap?.close();worker.postMessage({type:'rendered'});return;}
        if(stats.decoded===1){
          status(iapClaimed?'接続中 · JPEG + iAP':'接続中 · JPEG','live');
          $('hudMetrics').hidden=false;
        }
        bitmap?.close();bitmap=m.bitmap;$('placeholder').hidden=true;draw();worker.postMessage({type:'rendered'});
      }else if(m.error)log('decode-error',{error:m.error});
    };
    worker.onerror=e=>{fail(new Error(e?.message||'映像デコードWorkerの起動に失敗しました。ページを再読み込みしてください。'));void disconnect();};
    if(activeInitMode==='ep1-wake'){
      const w=await device.transferOut(1,MFI_PROBE);
      log('ep1-wake',{status:w.status,hex:toHex(MFI_PROBE)});
      await sleep(50);
    }
    status('開始コマンド送信中...','connecting');
    const r=await device.transferOut(1,CMD_START);if(r.status!=='ok')throw new Error(`Bulk OUT: ${r.status}`);
    log('start',{hex:'bb aa 05 00 00',initMode:activeInitMode,iapClaimed});running=true;status('接続中 · 受信待機...','connecting');
    $('disconnect').disabled=false;$('snapshot').disabled=false;$('freeze').disabled=false;$('record').disabled=false;
    void acquireWakeLock();
    pump=readLoop(token);
    if(activeInitMode!=='minimal'){
      clearTimeout(fallbackTimer);
      fallbackTimer=setTimeout(()=>void fallbackToMinimalIfSilent(token),2000);
    }
  }catch(e){fail(e);await disconnect();}finally{if(!running){$('connect').disabled=false;$('connectHero').disabled=false;$('initMode').disabled=false;}}
}
function disconnect(){
  if(closing)return closing;
  closing=(async()=>{
    clearTimeout(fallbackTimer);fallbackTimer=null;
    const d=device;running=false;iapActive=false;setFrozen(false);session++;firstIapResolve?.(null);firstIapResolve=null;receiveAck?.();receiveAck=null;stopRecording();status('切断処理中','connecting');
    void releaseWakeLock();
    if(d?.opened){
      try{await Promise.race([d.transferOut(1,CMD_STOP),sleep(700)]);log('stop');}catch(e){log('stop-error',{error:String(e)});}
      try{await d.close();}catch(e){log('close-error',{error:String(e)});}
    }
    await Promise.allSettled([pump,iapPump]);device=null;pump=null;iapPump=null;worker?.terminate();worker=null;
    if(!running){iapState='未接続';$('hudMetrics').hidden=true;}
    $('connect').disabled=false;$('connectHero').disabled=false;$('initMode').disabled=false;
    $('disconnect').disabled=true;$('snapshot').disabled=true;$('freeze').disabled=true;$('record').disabled=true;
    if(!$('error').textContent)status('未接続','idle');else status('未接続','error');
  })().finally(()=>{closing=null;});return closing;
}
function stopRecording(){clearTimeout(recordTimer);recordTimer=null;if(recorder&&recorder.state!=='inactive')recorder.stop();}
function toggleRecord(){
  if(recorder?.state==='recording'){stopRecording();return;}
  if(!bitmap){fail(new Error('映像を受信してから録画を開始してください。'));return;}
  try{
    const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
    if(!mime)throw new Error('このブラウザはWebM録画に対応していません。');
    recorded=[];let recordedBytes=0;recordStream=canvas.captureStream(30);recorder=new MediaRecorder(recordStream,{mimeType:mime,videoBitsPerSecond:2000000});
    recorder.ondataavailable=e=>{if(e.data.size){recorded.push(e.data);recordedBytes+=e.data.size;if(recordedBytes>128*1024*1024)stopRecording();}};
    recorder.onstop=()=>{
      download(new Blob(recorded,{type:mime}),`dearsee-${stamp()}.webm`);
      recorded=[];recordStream?.getTracks().forEach(t=>t.stop());recordStream=null;recorder=null;recordStartedAt=0;
      $('record').classList.remove('is-recording');$('recordLabel').textContent='録画';$('recBadge').hidden=true;
      log('record-stop');showToast('録画ファイルを保存しました');
    };
    recorder.onerror=e=>{fail(e.error||e);stopRecording();};
    recorder.start(1000);recordStartedAt=performance.now();
    $('record').classList.add('is-recording');$('recordLabel').textContent='停止・保存';$('recTimer').textContent='00:00';$('recBadge').hidden=false;
    log('record-start',{mime});
    const current=recorder;recordTimer=setTimeout(()=>{if(recorder===current&&recorder.state==='recording')stopRecording();},300000);
  }catch(e){fail(e);recordStream?.getTracks().forEach(t=>t.stop());}
}
function diagnostics(){
  const now=performance.now(),dt=(now-lastTick)/1000;
  if(running&&dt>0){fps=((stats.decoded||0)-lastDecoded)/dt;throughput=(bytes-lastBytes)/dt;lastBytes=bytes;lastDecoded=stats.decoded||0;lastTick=now;}
  if(recorder?.state==='recording'&&recordStartedAt)$('recTimer').textContent=formatDuration((now-recordStartedAt)/1000);
  if(running&&stats.width)$('hudMetrics').textContent=`${stats.width}×${stats.height} · ${fps.toFixed(1)} fps`;
  const modeKey=running?activeInitMode:($('initMode')?.value||activeInitMode);
  const iapSummary=iapClaimed?`${iapState} (IN ${iapPacketsIn} / OUT ${iapPacketsOut})`:iapState;
  const pauseSummary=pauseCount?`${pauseCount} 回（最大 ${maxPauseMs.toFixed(0)} ms）`:'0 回';
  const values={'VID / PID':'2CE3 / 3828','Interface / Alt':iapClaimed?'0 (iAP) + 1 / 1':'1 / 1','Endpoint':'IN 0x81 / OUT 0x01','初期化モード':MODE_LABELS[modeKey]||modeKey,'iAP (Interface 0)':iapSummary,'状態':running?(frozen?'一時停止中':'受信中'):'未接続','形式':'JPEG（AA BB）','実測解像度':stats.width?`${stats.width} × ${stats.height}`:'—','実測FPS':running?fps.toFixed(1):'—','受信速度':running?`${(throughput/1024).toFixed(1)} KiB/s`:'—','受信バイト':bytes.toLocaleString(),'受信フレーム':stats.frames||0,'デコード成功':stats.decoded||0,'デコード失敗':stats.decodeErrors||0,'150ms超の受信空白':pauseSummary,'送信リングリセット':stats.ringResets||0,'番号欠落（推定）':stats.sequenceMissing||0,'未完了フレーム':stats.incompleteFrames||0,'描画待ち破棄':stats.decodeQueueDropped||0,'JPEG構造エラー':stats.invalidJpeg||0,'Transfer Error':transferErrors,'Timeout':timeouts,'受信時間':t0?`${((now-t0)/1000).toFixed(0)} 秒`:'—'};
  $('diagnostics').replaceChildren(...Object.entries(values).map(([k,v])=>{const div=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=String(v);div.append(dt,dd);return div;}));
  if(running)log('metrics',{bytes,decoded:stats.decoded||0,frames:stats.frames||0,fps,throughput,pauseCount,ringResets:stats.ringResets||0,iapPacketsIn,iapPacketsOut,elapsed:(now-t0)/1000});
}

$('connect').onclick=connect;$('connectHero').onclick=connect;$('disconnect').onclick=()=>void disconnect();
$('snapshot').onclick=()=>triggerSnapshot('ui');
$('freeze').onclick=()=>setFrozen(!frozen);
$('record').onclick=toggleRecord;
$('fullscreen').onclick=()=>{const promise=document.fullscreenElement?document.exitFullscreen():screenEl.requestFullscreen();promise.catch(fail);};
$('rotate').onclick=()=>{if(recorder?.state==='recording'){fail(new Error('録画停止後に回転してください。'));return;}rotation=(rotation+90)%360;draw();};
$('zoomBadge').onclick=()=>{setZoom(1);showToast('ズームをリセットしました');};
$('resetView').onclick=resetView;
$('gridToggle').onchange=()=>{ $('gridLayer').hidden=!$('gridToggle').checked; };
for(const id of ['flipX','flipY','zoom','brightness','contrast'])$(id).oninput=()=>{if(id==='zoom'&&Number($('zoom').value)<=1){panX=0;panY=0;}draw();};
$('initMode').onchange=diagnostics;
$('export').onclick=()=>download(new Blob([JSON.stringify({build:import.meta.url,initMode:activeInitMode,iap:{state:iapState,claimed:iapClaimed,probeSent:iapProbeSent,packetsIn:iapPacketsIn,bytesIn:iapBytesIn,packetsOut:iapPacketsOut},pauses:{count:pauseCount,maxMs:Number(maxPauseMs.toFixed(1)),lastMs:Number(lastPauseMs.toFixed(1)),samples:pauseSamples},stats,bytes,transferErrors,timeouts,fps,throughput,elapsed:t0?(performance.now()-t0)/1000:0,logs},null,2)],{type:'application/json'}),`dearsee-diagnostics-${stamp()}.json`);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&running)void acquireWakeLock();});
navigator.usb?.addEventListener('disconnect',e=>{if(e.device===device){fail(new Error('USBカメラが取り外されました。再接続後、接続ボタンを押してください。'));void disconnect();}});
addEventListener('pagehide',()=>{clearTimeout(fallbackTimer);running=false;iapActive=false;void releaseWakeLock();void device?.close();worker?.terminate();bitmap?.close();recordStream?.getTracks().forEach(t=>t.stop());});
setInterval(diagnostics,1000);draw();diagnostics();
