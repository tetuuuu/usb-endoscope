"""Capture only the enumerated camera. Run as administrator for USBPcap access."""
import subprocess, pathlib, sys, time, ctypes, re, json, argparse, os
ROOT=pathlib.Path(__file__).resolve().parents[1]
USBPCAP=pathlib.Path(r'C:\Program Files\USBPcap\USBPcapCMD.exe')
TSHARK=pathlib.Path(r'C:\Program Files\Wireshark\tshark.exe')

def locate():
    for hub in range(1,16):
        device=rf'\\.\USBPcap{hub}'
        r=subprocess.run([str(USBPCAP),'--extcap-interface',device,'--extcap-config'],capture_output=True)
        text=r.stdout.decode('mbcs',errors='replace')
        match=re.search(r'value \{arg=99\}\{value=(\d+)_\d+\}\{display=com\.useeplus\.protocol\}.*?\{parent=(\d+)\}',text)
        if match:return device,int(match[2])
    raise RuntimeError('Camera was not found in USBPcap topology; no capture started')

def main():
    p=argparse.ArgumentParser();p.add_argument('--seconds',type=float,default=25);p.add_argument('--poc',action='store_true');p.add_argument('--async-compare',action='store_true');p.add_argument('--raw-compare',action='store_true');p.add_argument('--name',default='cli-start-stop');a=p.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}',a.name):raise SystemExit('Name must contain only letters, numbers, hyphen and underscore')
    if not 1<=a.seconds<=3600:raise SystemExit('Duration must be between 1 and 3600 seconds')
    out=ROOT/'captures';out.mkdir(exist_ok=True)
    report={'admin':bool(ctypes.windll.shell32.IsUserAnAdmin()),'started':time.time()}
    log=out/(a.name+'-capture.json')
    capture=None
    try:
        if not report['admin']:raise RuntimeError('Administrator token required; relaunch this script with approved UAC elevation')
        hub,address=locate();report.update(hub=hub,address=address)
        raw=out/(a.name+'.pcap');target=out/(a.name+'.pcapng')
        with (out/(a.name+'-usbpcap.stdout')).open('wb') as so,(out/(a.name+'-usbpcap.stderr')).open('wb') as se:
            capture=subprocess.Popen([str(USBPCAP),'-d',hub,'--devices',str(address),'-o',str(raw),'-s','65535','-b','4194304'],stdin=subprocess.PIPE,stdout=so,stderr=se)
            time.sleep(1)
            if capture.poll() is not None:raise RuntimeError(f'USBPcap exited: {capture.returncode}')
            if a.raw_compare:
                report['raw_io_exits']=[]
                with (out/(a.name+'-raw.log')).open('w',encoding='utf-8') as po:
                    for raw_io in [False,True]:
                        cmd=[sys.executable,str(ROOT/'poc/async_probe.py'),'--seconds','25','--depth','8']+(['--raw-io'] if raw_io else [])
                        report['raw_io_exits'].append(subprocess.run(cmd,cwd=ROOT,stdout=po,stderr=subprocess.STDOUT).returncode)
                        time.sleep(.5)
            elif a.async_compare:
                report['async_exits']=[]
                with (out/(a.name+'-async.log')).open('w',encoding='utf-8') as po:
                    for depth in [1,8]:
                        report['async_exits'].append(subprocess.run([sys.executable,str(ROOT/'poc/async_probe.py'),'--seconds','25','--depth',str(depth)],cwd=ROOT,stdout=po,stderr=subprocess.STDOUT).returncode)
                        time.sleep(.5)
            elif a.poc:
                with (out/(a.name+'-poc.log')).open('w',encoding='utf-8') as po:
                    report['poc_exit']=subprocess.run([sys.executable,str(ROOT/'poc/main.py'),'--seconds',str(max(1,a.seconds-3))],cwd=ROOT,stdout=po,stderr=subprocess.STDOUT).returncode
            else:time.sleep(a.seconds)
            capture.terminate();capture.wait(timeout=5);capture=None
        # Re-serialize only the target address; inject-descriptors is deliberately off.
        r=subprocess.run([str(TSHARK),'-r',str(raw),'-Y',f'usb.device_address == {address}','-w',str(target)],capture_output=True)
        report['conversion_exit']=r.returncode;report['conversion_stderr']=r.stderr.decode('utf-8',errors='replace')
        report['pcapng_bytes']=target.stat().st_size if target.exists() else 0
        if r.returncode:raise RuntimeError('tshark conversion failed; see conversion_stderr')
        records=subprocess.run([str(TSHARK),'-r',str(target),'-T','fields','-e','usb.device_address'],capture_output=True,check=True).stdout.decode().splitlines()
        report['records']=len(records)
        if not records:raise RuntimeError('Capture contains no target USB records')
        if any(line.strip()!=str(address) for line in records):raise RuntimeError('Unexpected device address in target capture')
    except Exception as e:report['error']=repr(e)
    finally:
        if capture is not None:capture.terminate();capture.wait(timeout=5)
        report['ended']=time.time();log.write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report,indent=2))
    return 1 if 'error' in report else 0

if __name__=='__main__':sys.exit(main())
