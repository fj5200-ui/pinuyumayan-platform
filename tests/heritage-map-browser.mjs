import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {isPointWithinHeritageBounds,parseHeritageClusterQuery,parseHeritageQuery} from "../packages/platform-contract/heritage.ts";
import {LICENSES} from "../packages/platform-contract/rights.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";

const apiOrigin="http://127.0.0.1:19441",webOrigin="http://127.0.0.1:19442";
const rights={code:"CC0-1.0",rawLabel:"CC0 1.0",version:"1.0",officialUri:LICENSES["CC0-1.0"].uri,labelState:"verified",sourceTitle:"測試來源",sourceUri:"https://example.com/source",provider:"隔離測試",creator:null,rightsHolder:null,attribution:"隔離合成資料",sourceVersion:"1",adaptation:"none",modificationNote:null,rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:false};
function place(digit,title,point,category="village",indigenousTitle=null){
 return {id:digit.repeat(64),kind:"places",title,indigenousTitle,category,summary:"隔離合成地點",body:[],tribes:[],area:"合成範圍",visibility:point?"precise":"approximate",point,rights,publishedAt:"2026-12-07T00:00:00Z"};
}
const places=[place("a","測試位置甲",[121.22,22.15]),place("b","測試位置乙",[121.9,22.7],"village","Synthetic marker B"),place("c","測試地標",[121.8,24],"landmark"),place("d","測試概略區域",null),place("e","舊版相容地點",[121.5,23.25])];
const requests=[];
const base={schemaVersion:"1.0.0",generation:GENERATION};
const fixture=createServer((req,res)=>{
 const url=new URL(req.url,apiOrigin),params=Object.fromEntries(url.searchParams);
 function send(value,status=200){res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(value));}
 if(!url.pathname.startsWith("/api/v1/heritage/places"))return send({},503);
 const isCluster=url.pathname.endsWith("/clusters");
 if(url.pathname.startsWith("/api/v1/heritage/places/")&&!isCluster){
  const item=places.find(p=>p.id===url.pathname.split("/").at(-1));
  return item?send(item):send({},404);
 }
 const query=isCluster?parseHeritageClusterQuery(params):parseHeritageQuery("places",params);
 if(!query)return send({},400);
 const markerDetails=isCluster&&url.searchParams.get("markers")==="1";
 requests.push({isCluster,...query,markerDetails});
 if(markerDetails&&query.q==="舊版相容地點")return send({code:"INVALID_QUERY"},400);
 if(isCluster&&query.q==="故障測試")return send({},503);
 const visible=places.filter(p=>(!query.q||p.title.includes(query.q))&&(query.category==="all"||query.category===p.category)&&(!query.bbox||p.point&&isPointWithinHeritageBounds(p.point,query.bbox)));
 if(!isCluster)return send({...base,kind:"places",page:query.page,limit:query.limit,total:visible.length,items:visible.slice((query.page-1)*query.limit,query.page*query.limit)});
 const {bbox,grid}=query,[west,south,east,north]=bbox,groups=new Map();
 for(const p of visible){
  const column=Math.min(grid-1,Math.floor((p.point[0]-west)/(east-west)*grid));
  const row=Math.min(grid-1,Math.floor((p.point[1]-south)/(north-south)*grid));
  const key=row*grid+column;
  const group=groups.get(key);
  if(group){
   group.count++;group.placeId=null;
   if(markerDetails)group.marker=null;
  }
  else groups.set(key,{column,row,center:p.point,count:1,placeId:p.id,
   ...(markerDetails?{marker:{title:p.title,indigenousTitle:p.indigenousTitle,category:p.category}}:{})});
 }
 return send({...base,bbox:query.q==="過期範圍"?[0,0,1,1]:bbox,grid,total:visible.length,clusters:[...groups].sort(([a],[b])=>a-b).map(([,group])=>group)});
});

const checks=[],errors=[],pending=new Map();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(name,value)=>{checks.push({name,passed:Boolean(value)});assert.ok(value,name);console.log("PASS",name);};
async function waitFor(probe){
 for(let i=0;i<100;i++){try{const result=await probe();if(result)return result;}catch{}await delay(200);}
}
const first="/map?"+new URLSearchParams({q:"測試",category:"village",limit:"1"});
let chrome,web,session,sequence=0;
try {
 await new Promise((resolve,reject)=>{fixture.once("error",reject);fixture.listen(19441,"127.0.0.1",resolve);});
 web=spawn(process.execPath,["/work/node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","19442"],{cwd:"/work/apps/web",env:{...process.env,STATUS_API_ORIGIN:apiOrigin,NEXT_TELEMETRY_DISABLED:"1"},stdio:"inherit"});
 assert.ok(await waitFor(async()=>(await fetch(webOrigin+first)).ok));
 chrome=spawn("/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=19443","--user-data-dir=/tmp/r43-map-chrome","about:blank"],{stdio:"ignore"});
 const target=await waitFor(async()=>(await(await fetch("http://127.0.0.1:19443/json/list")).json()).find(item=>item.type==="page"));
 assert.ok(target);
 session=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{session.onopen=resolve;session.onerror=reject;});
 session.onmessage=event=>{
  const message=JSON.parse(event.data),waiting=pending.get(message.id);
  if(waiting){pending.delete(message.id);message.error?waiting.reject(message.error):waiting.resolve(message.result);}
  if(message.method==="Runtime.exceptionThrown")errors.push(message.params.exceptionDetails.text);
 };
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});session.send(JSON.stringify({id,method,params}));});
 async function evaluate(expression){
  const response=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if(response.exceptionDetails)throw Error(response.exceptionDetails.text);
  return response.result.value;
 }
 const until=expression=>waitFor(()=>evaluate(expression));
 async function navigate(path){
  await send("Page.navigate",{url:webOrigin+path});
  assert.ok(await until(`location.pathname+location.search===${JSON.stringify(path)} && document.readyState==='complete' && !!document.querySelector('main')`));
 }
 await send("Page.enable");await send("Runtime.enable");
 for(const [width,theme] of [[320,"light"],[390,"dark"],[1440,"light"]]){
  await send("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});
  await navigate(first);
  check(`${width} ${theme} fits viewport and 44px target`,await evaluate("document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('.heritage-map-marker').getBoundingClientRect().width>=44&&document.querySelector('.heritage-map-marker').getBoundingClientRect().height>=44"));
 }
 check("overview pins only the two precise matches",await evaluate("document.querySelectorAll('.heritage-map-marker').length===1&&document.querySelector('.heritage-map-marker').textContent==='2'&&document.querySelector('main').textContent.includes('3 筆已發布記錄')"));
 check("query, category and marker opt-in are forwarded with the configured bounds",requests.some(r=>r.isCluster&&r.markerDetails&&r.q==="測試"&&r.category==="village"&&r.bbox.join(",")==="118,21.8,122.2,26.4"&&r.grid===4));
 await evaluate("document.querySelector('.heritage-map-marker').click()");
 check("cluster action loads its actual bounds and resets list pagination",await until("location.search.includes('bbox=')&&document.querySelectorAll('.heritage-map-marker').length===2&&document.querySelector('main').textContent.includes('2 筆已發布記錄')"));
 check("zoom and pager retain the same search, category, and bounds",await evaluate("(()=>{ const url=new URL(document.querySelector('.language-pagination a').href),p=new URLSearchParams(location.search);return ['bbox','q','category'].every(k=>p.get(k)===url.searchParams.get(k))&&url.searchParams.get('page')==='2' })()"));
 const drillParams=await evaluate("Object.fromEntries(new URLSearchParams(location.search))");
 check("list and map read the same selected bounds",requests.some(r=>r.isCluster&&r.bbox.join(",")===drillParams.bbox)&&requests.some(r=>!r.isCluster&&r.bbox?.join(",")===drillParams.bbox));
 check("singleton outside the current list page retains approved accessible names and category",await evaluate(`(()=>{const marker=document.querySelector('.heritage-map-marker[href="/map/${places[1].id}"]');return !!marker&&marker.getAttribute('aria-label')==='測試位置乙，Synthetic marker B，部落'&&marker.textContent==='部落'&&!document.querySelector('.heritage-record a[href="/map/${places[1].id}"]')})()`));
 await send("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:false});
 check("touch-width map shows the full approved name in a visible legend",await evaluate(`(()=>{const link=document.querySelector('.heritage-map-legend a[href="/map/${places[1].id}"]');return !!link&&link.getBoundingClientRect().height>=44&&link.textContent.includes('測試位置乙')&&link.querySelector('[lang=pyu]').textContent==='Synthetic marker B'&&document.documentElement.scrollWidth<=innerWidth+1})()`));
 await evaluate("document.querySelector('input[name=q]').value='測試位置乙';document.querySelector('form.content-filter').requestSubmit()");
 check("form submission keeps the viewport and locates the matching public site",await until(`new URLSearchParams(location.search).get('bbox')===${JSON.stringify(drillParams.bbox)}&&document.querySelectorAll('.heritage-map-marker').length===1&&document.querySelector('.heritage-map-marker').getAttribute('aria-label')==='測試位置乙，Synthetic marker B，部落'`));
 await evaluate("document.querySelector('.heritage-map-marker').click()");
 check("singleton opens the actual public detail",await until(`location.pathname==='/map/${places[1].id}'&&document.querySelector('h1').textContent==='測試位置乙'`));
 await navigate("/map?"+new URLSearchParams({...drillParams,q:"測試位置乙"}));
 await evaluate("document.querySelector('.heritage-map-heading a').click()");
 check("overview resets only geographic bounds",await until("(()=>{const p=new URLSearchParams(location.search);return !p.has('bbox')&&p.get('category')==='village'&&p.get('q')==='測試位置乙'&&!document.querySelector('.heritage-map-heading a')})()"));
 await navigate("/map?"+new URLSearchParams({q:"舊版相容地點"}));
 check("legacy cluster rejection retries once without the opt-in",requests.filter(r=>r.isCluster&&r.q==="舊版相容地點").map(r=>r.markerDetails).join(",")==="true,false");
 check("legacy cluster preserves the current list-based marker name",await evaluate("document.querySelector('.heritage-map-marker')?.getAttribute('aria-label')==='舊版相容地點'"));
 for(const q of ["故障測試","過期範圍"]){
  await navigate("/map?"+new URLSearchParams({q}));
  check(q+" shows unavailable while the list remains usable",await evaluate("document.querySelector('#place-map [role=status]').textContent.includes('暫時無法取得')&&!document.querySelector('.heritage-map-grid')&&!!document.querySelector('#place-results')"));
  check(q+" does not retry the legacy projection",requests.filter(r=>r.isCluster&&r.q===q).every(r=>r.markerDetails));
 }
 await navigate("/map?"+new URLSearchParams({q:"測試概略區域"}));
 check("approximate location remains searchable without a point",await evaluate("document.querySelector('#place-map [role=status]').textContent.includes('沒有符合')&&!document.querySelector('.heritage-map-marker')&&document.querySelector('.heritage-record').textContent.includes('僅公開概略區域')"));
 check("no uncaught browser exceptions",errors.length===0);
} finally {
 const report={fixture:"synthetic public heritage projection only",checks,requests:requests.length,errors};
 await writeFile("/out/heritage-map-browser.json",JSON.stringify(report,null,2)+"\n");
 session?.close();chrome?.kill();web?.kill();fixture.closeAllConnections();fixture.close();
}
