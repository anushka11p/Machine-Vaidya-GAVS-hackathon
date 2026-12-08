"""Run the Machine Vaidya API, desktop app and optional LAN HTTPS endpoint."""
import argparse
import json
import os
from pathlib import Path
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlsplit

ROOT=Path(__file__).resolve().parent


def load_env():
    file=Path(os.environ.get('MV_CONFIG_FILE',str(ROOT/'.env')))
    if file.is_file():
        for line in file.read_text(encoding='utf-8').splitlines():
            if line.strip() and not line.lstrip().startswith('#') and '=' in line:
                name,value=line.split('=',1)
                from backend.connections import CONFIG_KEYS
                if name.strip() in CONFIG_KEYS:
                    os.environ.setdefault(name.strip(),value.strip().strip('\"\''))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',type=int,default=int(os.environ.get('PORT','8000')))
    args=parser.parse_args()
    load_env()
    import uvicorn
    from backend.api import create_app
    app=create_app()
    mobile_config=ROOT/'data'/'mobile-access.json'
    production=os.environ.get('MV_ENV')=='production'
    if mobile_config.exists() and os.environ.get('MV_DISABLE_MOBILE')!='1' and not production:
        import threading
        from http.server import HTTPServer
        class CertificateHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                certificate=ROOT/'data'/'tls'/'machine-vaidya-ca.crt'
                if urlsplit(self.path).path!='/machine-vaidya-ca.crt':
                    self.send_error(404);return
                data=certificate.read_bytes();self.send_response(200)
                self.send_header('Content-Type','application/x-x509-ca-cert');self.send_header('Content-Disposition','attachment; filename="machine-vaidya-ca.crt"')
                self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
            def log_message(self,*args): pass
        certificates=HTTPServer(('0.0.0.0',5442),CertificateHandler)
        threading.Thread(target=certificates.serve_forever,daemon=True).start()
        mobile=uvicorn.Server(uvicorn.Config(app,host='0.0.0.0',port=5443,ssl_keyfile=str(ROOT/'data'/'tls'/'server.key'),ssl_certfile=str(ROOT/'data'/'tls'/'server.crt'),log_level='warning'))
        threading.Thread(target=mobile.run,daemon=True).start()
        print('Phone HTTPS: '+json.loads(mobile_config.read_text())['url'],flush=True)
    print(f'Machine Vaidya is running at http://localhost:{args.port}',flush=True)
    print('Workshop data is persisted in SQLite. Keep this server running.',flush=True)
    uvicorn.run(app,host='0.0.0.0' if production else '127.0.0.1',port=args.port,log_level='warning',proxy_headers=production,forwarded_allow_ips=os.environ.get('FORWARDED_ALLOW_IPS','127.0.0.1'))
