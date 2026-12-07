import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const base='http://127.0.0.1:3281';
const p=spawn('node',['/opt/pinu/node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3281'],{stdio:['ignore','inherit','inherit']});
let n=0;
try {
 let ready=false;
 for(let i=0;i<80;i++){try{const r=await fetch(base+'/api/healthz',{signal:AbortSignal.timeout(500)});const j=await r.json();if(r.ok&&j.ready&&j.generation==='rebuild-20261206-1820'){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,150));}
 assert(ready);console.log('PASS candidate readiness');n++;
 for(const path of ['/community','/community/post/00000000-0000-4000-8000-000000000001','/cms/community']){
 const r=await fetch(base+path,{redirect:'manual'});assert([303,307,308].includes(r.status));assert(r.headers.get('location')?.startsWith('/login?'));console.log('PASS guest login redirect '+path);n++;
 }
 for(const [label,opts,expected,code] of [
 ['guest read',{},401,'AUTH_REQUIRED'],
 ['cross-origin write',{method:'POST',headers:{origin:'https://invalid.example','content-type':'application/json'},body:'{}'},403,'ORIGIN_DENIED'],
 ['guest same-origin write',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:'{}'},401,'AUTH_REQUIRED']
 ]){
 const r=await fetch(base+'/api/social?view=feed',opts);assert.equal(r.status,expected);assert.equal((await r.json()).code,code);assert(r.headers.get('cache-control')?.includes('no-store'));console.log('PASS '+label);n++;
 }
 const asset=await fetch(base+'/pds/social-heart.svg');assert(asset.ok);assert((await asset.text()).includes('<svg'));console.log('PASS adopted SVG');n++;
 console.log('RESULT '+n+'/8');
}finally{p.kill('SIGTERM');}
