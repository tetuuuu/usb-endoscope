"""LAN-only HTTPS static server. No camera access or video backend."""
import argparse,datetime,functools,http.server,ipaddress,json,os,pathlib,ssl,sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
STATE=ROOT/'.local-server'

def certificate(bind):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID,ExtendedKeyUsageOID
    STATE.mkdir(exist_ok=True)
    cert_path=STATE/'certificate.pem';key_path=STATE/'private-key.pem'
    if cert_path.exists() and key_path.exists():
        cert=x509.load_pem_x509_certificate(cert_path.read_bytes())
        names=cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        if ipaddress.ip_address(bind) in names.get_values_for_type(x509.IPAddress) and cert.not_valid_after_utc>datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(days=1):
            return cert_path,key_path,cert.fingerprint(hashes.SHA256()).hex()
    key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    subject=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Dearsee LAN test')])
    now=datetime.datetime.now(datetime.timezone.utc)
    cert=(x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key()).serial_number(x509.random_serial_number())
          .not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(days=30))
          .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(bind)),x509.IPAddress(ipaddress.ip_address('127.0.0.1')),x509.DNSName('localhost')]),critical=False)
          .add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True)
          .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),critical=False).sign(key,hashes.SHA256()))
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert_path,key_path,cert.fingerprint(hashes.SHA256()).hex()

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map={**http.server.SimpleHTTPRequestHandler.extensions_map,'.mjs':'text/javascript','.js':'text/javascript'}
    def list_directory(self,path):
        self.send_error(404);return None
    def translate_path(self,path):
        candidate=pathlib.Path(super().translate_path(path)).resolve()
        try:candidate.relative_to(pathlib.Path(self.directory).resolve())
        except ValueError:return str(pathlib.Path(self.directory)/'__not_found__')
        return str(candidate)
    def end_headers(self):
        self.send_header('Cache-Control','no-cache')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Permissions-Policy','usb=(self)')
        super().end_headers()

class Server(http.server.ThreadingHTTPServer):
    daemon_threads=True
    def verify_request(self,request,client_address):
        return ipaddress.ip_address(client_address[0]) in self.allowed_subnet

def detect_private_ip():
    import socket
    s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255',1))
        ip=s.getsockname()[0]
    finally:
        s.close()
    addr=ipaddress.ip_address(ip)
    if not addr.is_private or addr.is_loopback:raise SystemExit('Could not auto-detect a private LAN IPv4 address; pass --bind explicitly')
    return ip

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--bind',default='');parser.add_argument('--port',type=int,default=8443);parser.add_argument('--subnet',default='');args=parser.parse_args()
    bind=args.bind or detect_private_ip()
    subnet_str=args.subnet or f"{'.'.join(bind.split('.')[:3])}.0/24"
    address=ipaddress.ip_address(bind);subnet=ipaddress.ip_network(subnet_str,strict=False)
    if not address.is_private or address.is_unspecified or address not in subnet:raise SystemExit('Bind must be a specific private LAN address within the allowed subnet')
    directory=ROOT/'web/dist'
    if not (directory/'index.html').exists():raise SystemExit('Run node web/build.mjs first')
    cert,key,fingerprint=certificate(bind)
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.minimum_version=ssl.TLSVersion.TLSv1_2;context.load_cert_chain(cert,key)
    server=Server((bind,args.port),functools.partial(Handler,directory=str(directory)));server.allowed_subnet=subnet
    server.socket=context.wrap_socket(server.socket,server_side=True)
    state={'pid':os.getpid(),'url':f'https://{bind}:{args.port}','bind':bind,'port':args.port,'subnet':str(subnet),'directory':str(directory),'certificate_sha256':fingerprint}
    (STATE/'state.json').write_text(json.dumps(state,indent=2),encoding='utf8');print(json.dumps(state,indent=2),flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()

if __name__=='__main__':main()
