"""Export target-only USB records and summarize URB statuses without guessing format."""
import argparse,subprocess,pathlib,csv,io,json,collections
p=argparse.ArgumentParser();p.add_argument('capture',type=pathlib.Path);p.add_argument('--address',type=int,required=True);p.add_argument('--bus',type=int);p.add_argument('--tshark',default=r'C:\Program Files\Wireshark\tshark.exe');a=p.parse_args()
if not 1<=a.address<=127:raise SystemExit('Invalid USB address')
available=subprocess.run([a.tshark,'-G','fields'],check=True,capture_output=True).stdout.decode('utf-8',errors='replace')
names={line.split('\t')[2] for line in available.splitlines() if line.startswith('F\t') and len(line.split('\t'))>2}
wanted=['frame.number','frame.time_relative','frame.time_delta_displayed','usb.bus_id','usb.device_address','usb.endpoint_address','usb.urb_type','usb.irp_id','usb.irp_info.direction','usb.urb_status','usb.usbd_status','usb.transfer_type','usb.data_len','usb.setup.bmRequestType','usb.setup.bRequest','usb.setup.wValue','usb.setup.wIndex','usb.setup.wLength','usb.capdata']
fields=[f for f in wanted if f in names]
filt=f'usb.device_address == {a.address}'+(f' && usb.bus_id == {a.bus}' if a.bus else '')
cmd=[a.tshark,'-r',str(a.capture),'-Y',filt,'-T','fields','-E','header=y','-E','separator=/t','-E','quote=d']
for f in fields:cmd+=['-e',f]
r=subprocess.run(cmd,capture_output=True,check=True);text=r.stdout.decode('utf-8',errors='replace');rows=list(csv.DictReader(io.StringIO(text),delimiter='\t'))
out=a.capture.parent/(a.capture.stem+'-analysis');out.mkdir(exist_ok=True)
(out/'target-records.tsv').write_text(text,encoding='utf-8')
summary={'filter':filt,'records':len(rows),'endpoints':dict(collections.Counter(row.get('usb.endpoint_address','') for row in rows)),'statuses':dict(collections.Counter(row.get('usb.usbd_status') or row.get('usb.urb_status','') for row in rows)),'note':'USB records include submissions and completions. Their byte totals are not physical link throughput.'}
(out/'summary.json').write_text(json.dumps(summary,indent=2),encoding='utf-8');print(json.dumps(summary,indent=2))
