"""Controlled 1-vs-8 queued-read experiment. Only known start/stop commands."""
import sys,pathlib,os,time,json,argparse,collections,ctypes
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.deps'))
import libusb_package
_dll_dir=os.add_dll_directory(os.path.dirname(libusb_package.get_library_path()))
import usb1
_lib=ctypes.CDLL(libusb_package.get_library_path())
if not usb1.libusb1.loadLibrary(_lib):raise RuntimeError('Cannot select the required libusb DLL before initialization')

def run(depth,seconds,raw_io=False):
    out=ROOT/'analysis'/time.strftime(f'async-q{depth}-raw{int(raw_io)}-%Y%m%d-%H%M%S');out.mkdir(parents=True)
    events=[];transfers=[];running=False;handle=None;claimed=False;started=False;total=0
    context=usb1.USBContext();context.open()
    report={'depth':depth,'raw_io':raw_io,'libusb_version':str(usb1.getVersion()),'requested_seconds':seconds,'start_epoch':time.time()}
    raw=(out/'payload.bin').open('wb')
    try:
        handle=context.openByVendorIDAndProductID(0x2ce3,0x3828,skip_on_error=False)
        if handle is None:raise RuntimeError('Camera not found')
        device=handle.getDevice()
        matches=[s for s in device.iterSettings() if s.getNumber()==1 and s.getAlternateSetting()==1]
        if len(matches)!=1:raise RuntimeError('Expected Interface 1 Alt 1 not found')
        endpoints={ep.getAddress():ep.getAttributes()&3 for ep in matches[0].iterEndpoints()}
        if endpoints!={0x81:2,1:2}:raise RuntimeError(f'Unexpected endpoint layout: {endpoints}')
        handle.claimInterface(1);claimed=True;handle.setInterfaceAltSetting(1,1)
        # python-libusb1 lacks these public C APIs. Use its native handle only
        # with the exact same DLL selected above; never mix DLL instances.
        native=handle._USBDeviceHandle__handle
        for name,nargs in [('libusb_endpoint_supports_raw_io',2),('libusb_get_max_raw_io_transfer_size',2),('libusb_endpoint_set_raw_io',3)]:
            function=getattr(_lib,name);function.restype=ctypes.c_int
            function.argtypes=[type(native),ctypes.c_uint8]+([ctypes.c_int] if nargs==3 else [])
        report['raw_io_supported']=_lib.libusb_endpoint_supports_raw_io(native,0x81)
        report['raw_io_max_transfer_size']=_lib.libusb_get_max_raw_io_transfer_size(native,0x81)
        if raw_io and report['raw_io_max_transfer_size']<0x4400:raise RuntimeError('RAW_IO maximum transfer size too small')
        result=_lib.libusb_endpoint_set_raw_io(native,0x81,int(raw_io));report['raw_io_set_result']=result
        if result<0:raise RuntimeError(f'RAW_IO policy result {result}')
        running=True
        def callback(transfer):
            nonlocal total
            status=transfer.getStatus();n=transfer.getActualLength();data=bytes(transfer.getBuffer()[:n]);total+=n
            events.append({'t':time.time(),'status':status,'length':n,'head':data[:16].hex()})
            if n:raw.write(data)
            if running and status in (usb1.TRANSFER_COMPLETED,usb1.TRANSFER_TIMED_OUT):transfer.submit()
        for _ in range(depth):
            transfer=handle.getTransfer();transfer.setBulk(0x81,0x4400,callback=callback,timeout=2000);transfers.append(transfer);transfer.submit()
        handle.bulkWrite(1,bytes.fromhex('bbaa050000'),timeout=1500);started=True
        t0=time.monotonic();deadline=t0+seconds
        while time.monotonic()<deadline:context.handleEventsTimeout(.1)
        report['stream_seconds']=time.monotonic()-t0
    except Exception as e:report['error']=repr(e)
    finally:
        running=False
        if handle is not None and started:
            try:handle.bulkWrite(1,bytes.fromhex('bbaa080000'),timeout=1500)
            except Exception as e:report['stop_error']=repr(e)
        for transfer in transfers:
            if transfer.isSubmitted():
                try:transfer.cancel()
                except usb1.USBErrorNotFound:pass
        end=time.monotonic()+3
        while any(t.isSubmitted() for t in transfers) and time.monotonic()<end:context.handleEventsTimeout(.05)
        report['pending_after_cancel']=sum(t.isSubmitted() for t in transfers)
        if handle is not None:
            if raw_io and claimed:
                try:report['raw_io_restore_result']=_lib.libusb_endpoint_set_raw_io(handle._USBDeviceHandle__handle,0x81,0)
                except Exception as e:report['restore_error']=repr(e)
            if claimed:
                try:handle.releaseInterface(1)
                except Exception as e:report['release_error']=repr(e)
            handle.close()
        context.close();raw.close()
        report.update(bytes=total,completions=len(events),statuses=dict(collections.Counter(e['status'] for e in events)),end_epoch=time.time())
        times=[e['t'] for e in events if e['status']==usb1.TRANSFER_COMPLETED and e['length']]
        report['silences_over_150ms_s']=[times[i]-times[i-1] for i in range(1,len(times)) if times[i]-times[i-1]>.15]
        (out/'events.json').write_text(json.dumps(events,indent=2),encoding='utf8')
        (out/'summary.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report,indent=2),flush=True)
    return 1 if 'error' in report else 0

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--depth',type=int,choices=[1,8],default=8);p.add_argument('--seconds',type=float,default=25);p.add_argument('--raw-io',action='store_true');a=p.parse_args()
    if not 1<=a.seconds<=120:raise SystemExit('Experiment duration must be 1..120 seconds')
    sys.exit(run(a.depth,a.seconds,a.raw_io))
