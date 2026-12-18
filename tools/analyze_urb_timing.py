"""Pair USBPcap submissions/completions and distinguish host idle from pending IN."""
import argparse, pathlib, subprocess, csv, io, json, statistics, collections

def number(value):
    return int(value, 0) if value else 0

def percentile(values, q):
    if not values: return None
    s=sorted(values); return s[round((len(s)-1)*q)]

def analyze(capture, address, bus, out):
    fields=['frame.number','frame.time_epoch','frame.time_relative','usb.bus_id','usb.device_address','usb.endpoint_address','usb.irp_id','usb.irp_info.direction','usb.usbd_status','usb.data_len','usb.capdata']
    cmd=[r'C:\Program Files\Wireshark\tshark.exe','-r',str(capture),'-Y',f'usb.device_address == {address} && usb.bus_id == {bus}','-T','fields','-E','header=y','-E','separator=/t','-E','quote=d']
    for f in fields:cmd+=['-e',f]
    result=subprocess.run(cmd,check=True,capture_output=True)
    rows=list(csv.DictReader(io.StringIO(result.stdout.decode('utf8')),delimiter='\t'))
    pending={}; pairs=[]; commands=[]; unmatched=[]; last_completion=None; frame_id=None; starts=[]; depth=0; max_depth=0
    for row in rows:
        ep=number(row['usb.endpoint_address']); direction=number(row['usb.irp_info.direction']); t=float(row['frame.time_relative']); key=(row['usb.irp_id'],ep)
        data=bytes.fromhex(row['usb.capdata'].replace(':','')) if row['usb.capdata'] else b''
        if ep==1 and direction==0 and data:
            commands.append({'frame':int(row['frame.number']),'t':t,'hex':data.hex(' ')})
        if ep!=0x81: continue
        if direction==0:
            if key in pending:unmatched.append({'type':'reused_pending_id','frame':row['frame.number']})
            pending[key]=row;depth+=1;max_depth=max(max_depth,depth)
        else:
            submit=pending.pop(key,None);depth=max(0,depth-1)
            if submit is None:unmatched.append({'type':'completion_without_submit','frame':row['frame.number']});continue
            ts=float(submit['frame.time_relative'])
            record={'submit_frame':int(submit['frame.number']),'complete_frame':int(row['frame.number']),'submit_t':ts,'complete_t':t,'latency_ms':(t-ts)*1000,'host_gap_ms':(ts-last_completion)*1000 if last_completion is not None else None,'completion_gap_ms':(t-last_completion)*1000 if last_completion is not None else None,'outstanding_before_completion':depth+1,'status':row['usb.usbd_status'],'length':len(data)}
            if data[:2]==b'\xaa\xbb' and len(data)>=12:
                record['frame_id']=data[5];record['cid']=data[2]
                if frame_id is not None:record['frame_counter_delta']=(data[5]-frame_id)%256
                if data[5]!=frame_id:starts.append({'t':t,'frame_id':data[5]})
                frame_id=data[5]
            pairs.append(record);last_completion=t
    good=[p for p in pairs if number(p['status'])==0 and p['length']]
    pauses=[p for p in good if p['completion_gap_ms'] is not None and p['completion_gap_ms']>=150]
    gaps=[p['host_gap_ms'] for p in good if p['host_gap_ms'] is not None]
    periodic=[p for p in pauses if p['completion_gap_ms']<1000]
    summary={'capture':str(capture),'bus':bus,'address':address,'records':len(rows),'paired_in_urbs':len(pairs),'successful_data_completions':len(good),'in_bytes':sum(p['length'] for p in good),'max_outstanding_in':max_depth,'unmatched':unmatched,'still_pending':len(pending),'completion_statuses':dict(collections.Counter(p['status'] for p in pairs)),'commands':commands,'host_gap_ms':{'median':statistics.median(gaps) if gaps else None,'p99':percentile(gaps,.99),'max':max(gaps) if gaps else None},'latency_ms':{'median':statistics.median([p['latency_ms'] for p in good]) if good else None,'p99':percentile([p['latency_ms'] for p in good],.99),'max':max((p['latency_ms'] for p in good),default=None)},'pauses_over_150ms':pauses,'periodic_pause_count':len(periodic),'periodic_pause_spacing_s_median':statistics.median([periodic[i]['complete_t']-periodic[i-1]['complete_t'] for i in range(1,len(periodic))]) if len(periodic)>1 else None,'note':'USBPcap records URBs at the Windows stack. Pending URB latency does not prove on-wire NAKs or distinguish firmware from host-controller/driver delay.'}
    phases=[];start=None
    for command in commands:
        if command['hex']=='bb aa 05 00 00':start=command
        elif command['hex']=='bb aa 08 00 00' and start is not None:
            stream=[p for p in good if start['t']<=p['complete_t']<=command['t']]
            local_pauses=[]
            for i in range(1,len(stream)):
                gap=(stream[i]['complete_t']-stream[i-1]['complete_t'])*1000
                if gap>=150:local_pauses.append({**stream[i],'stream_completion_gap_ms':gap})
            duration=command['t']-start['t']
            phases.append({'start_t':start['t'],'stop_t':command['t'],'seconds':duration,'data_completions':len(stream),'in_bytes':sum(p['length'] for p in stream),'max_outstanding_at_completion':max((p['outstanding_before_completion'] for p in stream),default=0),'pause_count':len(local_pauses),'pause_gap_ms_min':min((p['stream_completion_gap_ms'] for p in local_pauses),default=None),'pause_gap_ms_max':max((p['stream_completion_gap_ms'] for p in local_pauses),default=None),'pause_outstanding_counts':dict(collections.Counter(p['outstanding_before_completion'] for p in local_pauses)),'pause_examples':local_pauses[:2]})
            start=None
    summary['streaming_phases']=phases
    out.mkdir(parents=True,exist_ok=True)
    (out/'urb-timing-summary.json').write_text(json.dumps(summary,indent=2),encoding='utf8')
    (out/'urb-pairs.json').write_text(json.dumps(pairs,indent=2),encoding='utf8')
    (out/'frame-counter-times.json').write_text(json.dumps(starts,indent=2),encoding='utf8')
    small={k:v for k,v in summary.items() if k!='pauses_over_150ms'};small['pause_examples']=pauses[:4]
    print(json.dumps(small,indent=2));return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('capture',type=pathlib.Path);p.add_argument('--address',type=int,required=True);p.add_argument('--bus',type=int,required=True);p.add_argument('--out',type=pathlib.Path);a=p.parse_args()
    analyze(a.capture,a.address,a.bus,a.out or a.capture.parent/(a.capture.stem+'-analysis'))
