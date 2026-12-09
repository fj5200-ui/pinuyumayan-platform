#!/usr/bin/env python3
"""Private proof bridge. Loopback only; credentials/bodies never enter logs."""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
import http.client, ssl, signal, json, os, argparse
p=argparse.ArgumentParser();p.add_argument("--stage",required=True)
stage=Path(p.parse_args().stage).resolve()
class Handler(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def log_message(self,*args): pass
    def do_GET(self): self.forward()
    def do_POST(self): self.forward()
    def forward(self):
        if not self.path.startswith("/api/v1/native/"):
            self.send_error(404);return
        size=int(self.headers.get("Content-Length","0"))
        if size<0 or size>16384:
            self.send_error(413);return
        body=self.rfile.read(size) if size else None
        headers={k:v for k,v in self.headers.items() if k.lower() not in ("host","connection","transfer-encoding")}
        connection=http.client.HTTPConnection("127.0.0.1",4285,timeout=15)
        try:
            connection.request(self.command,self.path,body,headers)
            response=connection.getresponse();content=response.read(512001)
            if len(content)>512000:raise ValueError("upstream limit")
            self.send_response(response.status)
            for k,v in response.getheaders():
                if k.lower() not in ("connection","transfer-encoding","content-length","set-cookie"):
                    self.send_header(k,v)
            self.send_header("Content-Length",str(len(content)));self.send_header("Connection","close")
            self.end_headers();self.wfile.write(content)
        except Exception:
            content=b'{"code":"PRIVATE_BRIDGE_UNAVAILABLE"}'
            self.send_response(502);self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(content)));self.send_header("Connection","close")
            self.end_headers();self.wfile.write(content)
        finally:connection.close();self.close_connection=True
httpd=ThreadingHTTPServer(("127.0.0.1",28443),Handler)
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.minimum_version=ssl.TLSVersion.TLSv1_2
context.load_cert_chain(stage/"private-ca.pem",stage/"private-key.pem")
httpd.socket=context.wrap_socket(httpd.socket,server_side=True)
(stage/"tls-bridge.pid").write_text(str(os.getpid()))
print(json.dumps({"listening":"127.0.0.1:28443","upstream":"127.0.0.1:4285","requestsLogged":False}),flush=True)
httpd.serve_forever()
