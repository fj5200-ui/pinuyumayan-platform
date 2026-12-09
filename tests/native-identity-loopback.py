#!/usr/bin/env python3
"""Private test bridge; internal Docker network stays isolated."""
import argparse,asyncio,ipaddress,time,pathlib
p=argparse.ArgumentParser()
p.add_argument("--target",required=True)
p.add_argument("--target-port",type=int,default=4281)
p.add_argument("--port",type=int,default=4285)
p.add_argument("--stop-file",required=True)
p.add_argument("--seconds",type=int,default=3600)
a=p.parse_args()
target=ipaddress.ip_address(a.target)
if not target.is_private or target.is_loopback or target.is_unspecified:raise SystemExit("private container address required")
if not 1024<=a.port<=65535 or not 1<=a.target_port<=65535 or not 1<=a.seconds<=3600:raise SystemExit("invalid bounded bridge configuration")
stop=pathlib.Path(a.stop_file)
connections=0
async def forward(reader,writer):
 while True:
  data=await asyncio.wait_for(reader.read(65536),30)
  if not data:return
  writer.write(data)
  await asyncio.wait_for(writer.drain(),10)
async def handle(reader,writer):
 global connections
 tasks=[];remote=None
 if connections>=8:
  writer.close()
  return
 connections+=1
 try:
  upstream,remote=await asyncio.wait_for(asyncio.open_connection(str(target),a.target_port),5)
  tasks=[asyncio.create_task(forward(reader,remote)),asyncio.create_task(forward(upstream,writer))]
  done,pending=await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
  for task in done:task.result()
 except (TimeoutError,OSError,ConnectionError):pass
 finally:
  for task in tasks:task.cancel()
  if tasks:await asyncio.gather(*tasks,return_exceptions=True)
  writer.close()
  if remote:remote.close()
  connections-=1
async def main():
 server=await asyncio.start_server(handle,"127.0.0.1",a.port,limit=65536)
 print("private bridge ready on loopback",flush=True)
 try:
  deadline=time.monotonic()+a.seconds
  while time.monotonic()<deadline and not stop.exists():await asyncio.sleep(1)
 finally:
  server.close();await server.wait_closed()
asyncio.run(main())
