#!/usr/bin/env python3
"""Validation-only loopback adapter; no bearer or BFF secret leaves the Z1 relay."""
import json, socket, threading, time, urllib.request
from datetime import datetime, timezone
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

relay = "http://127.0.0.1:18792/relay"
stage = Path("/srv/pinuyumayan-validation/takeover-android-communication-20261209")
state = {"drop_next": False, "requests": []}
guard = threading.Lock()
def call(data):
    req=urllib.request.Request(relay,json.dumps(data).encode(),{"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=25) as response:
        return json.load(response)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def reply(self,status,value):
        payload=json.dumps(value,ensure_ascii=False).encode()
        self.send_response(status);self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","private, no-store");self.send_header("Content-Length",str(len(payload)));self.end_headers();self.wfile.write(payload)
    def do_GET(self): self.route()
    def do_POST(self): self.route()
    def route(self):
        try:
            if self.path == "/fixture" and self.command == "GET":
                profiles=[call({"actor":actor,"method":"GET","path":"__bootstrap"})["body"] for actor in (0,1)]
                accounts=[{**profile["account"],"session":profile["account"]["context"],"token":"synthetic-actor-"+str(i)} for i,profile in enumerate(profiles)]
                return self.reply(200,{"conversationId":profiles[0]["conversationId"],"accounts":accounts})
            if self.path == "/control/drop-next-send" and self.command == "POST":
                with guard: state["drop_next"]=True
                return self.reply(200,{"armed":True})
            if self.path == "/status" and self.command == "GET":
                with guard: snapshot=dict(state)
                return self.reply(200,snapshot)
            prefix="/api/v1/native/member/communication"
            if not (self.path == prefix or self.path.startswith(prefix+"?")): return self.reply(404,{"code":"NOT_FOUND"})
            if self.headers.get("X-Pinu-Generation")!="rebuild-20261206-1820" or any(self.headers.get(k) is not None for k in ("X-Pinu-Bff-Key","Cookie","Origin")):
                return self.reply(400,{"code":"INVALID_NATIVE_HEADERS"})
            auth=self.headers.get("Authorization","")
            if auth not in ("Bearer synthetic-actor-0","Bearer synthetic-actor-1"): return self.reply(401,{"code":"AUTH_REQUIRED"})
            length=int(self.headers.get("Content-Length","0"))
            if not 0 <= length <= 16384: return self.reply(413,{"code":"TOO_LARGE"})
            body=json.loads(self.rfile.read(length)) if length else None
            request={"actor":int(auth[-1]),"method":self.command,"path":self.path.removeprefix("/api/v1")}
            if body is not None: request["body"]=body
            start=time.monotonic()
            result=call(request)
            action=body.get("action") if isinstance(body,dict) else None
            with guard:
                drop=state["drop_next"] and action=="send" and result["status"]==200
                if drop: state["drop_next"]=False
                state["requests"].append({"actor":request["actor"],"method":self.command,"action":action,"status":result["status"],"nativeWithoutBff":result.get("transport",{}).get("withoutBff",False),"validatedNativeHeaders":True,"droppedAfterCommit":drop,"durationMs":int((time.monotonic()-start)*1000)})
                (stage/"relay-summary.json").write_text(json.dumps(state,indent=2))
            if drop:
                self.close_connection=True
                self.connection.shutdown(socket.SHUT_RDWR);self.connection.close()
                return
            return self.reply(result["status"],result.get("body"))
        except Exception:
            return self.reply(503,{"code":"VALIDATION_RELAY_UNAVAILABLE"})
server=ThreadingHTTPServer(("127.0.0.1",19717),Handler)
def cleanup_watch():
    end=datetime(2026,12,9,2,15,tzinfo=timezone.utc).timestamp()
    while time.time()<end and not (stage/"proxy.complete").exists():time.sleep(1)
    server.shutdown()
threading.Thread(target=cleanup_watch,daemon=True).start()
server.serve_forever();server.server_close()
