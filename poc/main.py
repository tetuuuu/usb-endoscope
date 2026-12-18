"""Bounded real-device JPEG acquisition; protocol hypothesis from reference OSS."""
import sys, pathlib, time, json, argparse, io
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'.deps'),str(ROOT/'tools')]
from usb_probe import find
import usb.util, usb.core
from PIL import Image
from protocol import JpegScanner

def run(seconds, wake=False, preview=False):
    out=ROOT/'analysis'/time.strftime('run-%Y%m%d-%H%M%S')
    out.mkdir(parents=True)
    events=[]
    def log(stage, **kw):
        event={'t':time.time(),'stage':stage,**kw}; events.append(event)
        if stage != 'read': print(json.dumps(event),flush=True)
    d=find(); claimed=False; started=False; frames=0; total=0; errors=0; pending=bytearray(); image=bytearray()
    t=time.monotonic(); frame_id=None; scanner=JpegScanner(); window=None; label=None
    if preview:
        import tkinter as tk
        from PIL import ImageTk
        window=tk.Tk(); window.title('Dearsee USB - real camera'); label=tk.Label(window); label.pack()
    try:
        if d is None: raise RuntimeError('Device not detected')
        log('detected',bus=d.bus,address=d.address,bcdDevice=d.bcdDevice)
        usb.util.claim_interface(d,1); claimed=True; log('claimed',interface=1)
        d.set_interface_altsetting(interface=1,alternate_setting=1); log('alternate',value=1)
        if wake:
            cmd=bytes.fromhex('ff55ff55ee10'); d.write(1,cmd,timeout=1500); log('wake',hex=cmd.hex())
            try: log('wake-response',hex=bytes(d.read(0x81,64,timeout=1500)).hex())
            except usb.core.USBError as e: log('wake-error',error=str(e))
        cmd=bytes.fromhex('bbaa050000'); d.write(1,cmd,timeout=1500); started=True; log('start',hex=cmd.hex())
        with (out/'payload.bin').open('wb') as raw:
            while time.monotonic()-t<seconds:
                try: b=bytes(d.read(0x81,0x4400,timeout=2000))
                except usb.core.USBTimeoutError as e:
                    errors+=1; log('timeout',error=str(e)); continue
                total+=len(b); raw.write(b); log('read',length=len(b),hex=b[:32].hex()); pending.extend(b)
                while len(pending)>=5:
                    p=pending.find(b'\xaa\xbb')
                    if p<0:
                        del pending[:-1]; break
                    if p: del pending[:p]
                    if len(pending)<5: break
                    n=int.from_bytes(pending[3:5],'little')+5
                    if n<5 or n>65540: del pending[:2]; continue
                    if len(pending)<n: break
                    packet=bytes(pending[:n]); del pending[:n]
                    if len(packet)>12 and packet[2] in (7,10):
                        if frame_id is not None and packet[5]!=frame_id and image:
                            log('dropped-incomplete',bytes=len(image)); image.clear(); scanner.reset()
                        frame_id=packet[5]
                        image.extend(packet[12:])
                    else: log('response',hex=packet[:128].hex())
                    while True:
                        s=image.find(b'\xff\xd8')
                        if s<0: image[:]=image[-1:] if image and image[-1]==255 else b''; scanner.reset(); break
                        if s: del image[:s]; scanner.reset()
                        end=scanner.end(image)
                        if end==-1: break
                        if end==-2: log('invalid-jpeg'); image.clear(); scanner.reset(); break
                        jpg=bytes(image[:end]); del image[:end]; scanner.reset()
                        try:
                            im=Image.open(io.BytesIO(jpg)); im.load(); frames+=1
                            if frames<=3: (out/f'frame-{frames:03}.jpg').write_bytes(jpg)
                            if frames==1: log('decoded',size=im.size,length=len(jpg))
                            if window is not None:
                                photo=ImageTk.PhotoImage(im); label.configure(image=photo); label.image=photo; window.update()
                        except Exception as err: errors+=1; log('decode-error',error=str(err))
                    if len(image)>4*1024*1024: image.clear(); scanner.reset(); log('overflow')
        elapsed=time.monotonic()-t
        log('summary',seconds=elapsed,frames=frames,bytes=total,errors=errors,fps=frames/elapsed,bytes_per_second=total/elapsed)
    except Exception as e: log('failure',error=repr(e))
    finally:
        if d is not None:
            if started:
                try: d.write(1,bytes.fromhex('bbaa080000'),timeout=1500); log('stop')
                except Exception as e: log('stop-error',error=str(e))
            if claimed:
                try: usb.util.release_interface(d,1)
                except Exception as e: log('release-error',error=str(e))
            usb.util.dispose_resources(d)
        (out/'events.json').write_text(json.dumps(events,indent=2),encoding='utf-8')
        if window is not None:
            try: window.destroy()
            except Exception: pass
        print(out)
    return frames

if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('--seconds',type=float,default=15); p.add_argument('--wake',action='store_true'); p.add_argument('--preview',action='store_true'); a=p.parse_args()
    sys.exit(0 if run(a.seconds,a.wake,a.preview) else 2)
