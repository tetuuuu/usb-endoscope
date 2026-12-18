"""Read-only USB descriptor probe. No configuration reset or driver changes."""
import sys, json, pathlib, datetime
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.deps'))
import usb.core, usb.util, libusb_package

def find():
    return libusb_package.find(idVendor=0x2ce3, idProduct=0x3828)

def probe():
    d = find()
    if d is None:
        raise RuntimeError('2ce3:3828 not found')
    result = {'timestamp': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'device': {k: getattr(d,k,None) for k in ['idVendor','idProduct','bcdDevice','bcdUSB','bDeviceClass','bDeviceSubClass','bDeviceProtocol','bMaxPacketSize0','bus','address','speed']}, 'strings': {}, 'configurations': []}
    try:
        for k in ['manufacturer','product','serial_number']:
            try: result['strings'][k] = getattr(d,k)
            except Exception as e: result['strings'][k] = str(e)
        for c in d:
            cfg = {k: getattr(c,k) for k in ['bConfigurationValue','wTotalLength','bNumInterfaces','bmAttributes','bMaxPower']}
            cfg['interfaces'] = []
            for i in c:
                intf = {k: getattr(i,k) for k in ['bInterfaceNumber','bAlternateSetting','bInterfaceClass','bInterfaceSubClass','bInterfaceProtocol','iInterface']}
                intf['endpoints'] = [{k:getattr(e,k) for k in ['bEndpointAddress','bmAttributes','wMaxPacketSize','bInterval']} for e in i]
                cfg['interfaces'].append(intf)
            result['configurations'].append(cfg)
        for name, dtype, size in [('device',1,18),('configuration',2,4096),('BOS',15,4096)]:
            try: result[name+'_raw'] = bytes(d.ctrl_transfer(0x80,6,dtype<<8,0,size,timeout=1500)).hex(' ')
            except Exception as e: result[name+'_error'] = str(e)
    finally: usb.util.dispose_resources(d)
    return result

if __name__ == '__main__':
    result = probe()
    (ROOT/'analysis').mkdir(exist_ok=True)
    (ROOT/'analysis/hardware.json').write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf-8')
    print(json.dumps(result,indent=2,ensure_ascii=False))
