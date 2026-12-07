import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerHomeWorkflow} from "../apps/api/src/home-workflow.ts";
import {isHomeMutation,homeEdit,permittedActions,isWorkflowSnapshot,isHomeRestoreInput,isHomeRevisionPage,parseHomeRevisionQuery} from "../packages/platform-contract/home-workflow.ts";
import {SAFE_HOME} from "../packages/platform-contract/home.ts";
const a="ab8da9a2-c4b5-41f6-a8e7-dbeadca21117",b="c7a57bce-f7a0-4fde-9dbe-69aef27655c9",c="e3205ace-c965-4c6f-bb3c-8d101b7306c4";
const context="2".repeat(64);
const id=(who,role,level="totp")=>({id:who,displayName:"隔離驗證",level,grants:[{role:"member",scope:"self"},{role,scope:"home"}],expiresAt:"2026-12-07T03:00:00.000Z",validationOnly:true});
const draft={id:a,authorId:a,reviewerId:null,state:"draft",version:1,baseRevision:1,publishedRevision:null,config:SAFE_HOME,note:"",updatedAt:"2026-12-07T01:40:00.000Z"};
test("home workflow permits only bounded editable fields and versioned actions",()=>{const save={context,action:"save",id:a,expectedVersion:1,note:"",edit:homeEdit(SAFE_HOME)};assert.ok(isHomeMutation(save));assert.equal(isHomeMutation({...save,context:undefined}),false);assert.equal(isHomeMutation({...save,context:a}),false);assert.equal(isHomeMutation({...save,edit:{...save.edit,assets:[]}}),false);assert.equal(isHomeMutation({...save,edit:{...save.edit,title:"<script>"}}),false);assert.equal(isHomeMutation({...save,expectedVersion:0}),false);assert.equal(isHomeMutation({context,action:"publish",id:a,expectedVersion:1,note:""}),false);assert.ok(isHomeMutation({context,action:"create",id:a,expectedVersion:0,note:""}));});
test("editor ownership, independent review and independent publish controls",()=>{assert.deepEqual(permittedActions(id(a,"content-editor"),draft),["save","submit","archive"]);assert.deepEqual(permittedActions(id(b,"content-editor"),draft),[]);assert.deepEqual(permittedActions(id(a,"content-reviewer"),{...draft,state:"submitted"}),[]);assert.deepEqual(permittedActions(id(b,"content-reviewer"),{...draft,state:"submitted"}),["approve","return"]);assert.deepEqual(permittedActions(id(b,"content-publisher"),{...draft,state:"approved",reviewerId:b}),[]);assert.deepEqual(permittedActions(id(c,"content-publisher"),{...draft,state:"approved",reviewerId:b}),["publish"]);assert.deepEqual(permittedActions(id(c,"content-publisher","password"),{...draft,state:"approved",reviewerId:b}),[]);});
test("workflow read contract requires an opaque context and rejects extra private fields",()=>{const v={context,identity:id(a,"content-editor"),activeRevision:1,activeConfig:SAFE_HOME,drafts:[draft]};assert.ok(isWorkflowSnapshot(v));assert.equal(isWorkflowSnapshot({...v,context:a}),false);assert.equal(isWorkflowSnapshot({...v,secret:"value"}),false);});
test("restoration uses a bounded cursor, an older source, and both session and active revision",()=>{
 assert.deepEqual(parseHomeRevisionQuery({before:"12"}),{before:12});
 assert.equal(parseHomeRevisionQuery({before:["12","13"]}),null);
 assert.equal(parseHomeRevisionQuery({before:"12\n"}),null);
 const restore={context,id:a,sourceRevision:1,activeRevision:2,note:"復原已發布配置"};
 assert.ok(isHomeRestoreInput(restore));
 assert.equal(isHomeRestoreInput({...restore,sourceRevision:2}),false);
 assert.equal(isHomeRestoreInput({...restore,config:SAFE_HOME}),false);
 const item={revision:1,config:SAFE_HOME,publishedAt:"2026-12-07T01:40:00.000Z"};
 const page={context,activeRevision:2,items:[item],nextBefore:null};
 assert.ok(isHomeRevisionPage(page));
 assert.equal(isHomeRevisionPage({...page,items:[item,item]}),false);
 assert.equal(isHomeRevisionPage({...page,nextBefore:1}),false);
});

test("HTTP workflow writes apply only with the context issued for the current session",async t=>{
 const app=Fastify();
 t.after(()=>app.close());
 const calls=[];
 const sessions=[];
 const identity=id(a,"content-editor");
 let sessionId=b;
 const pool={query:async(sql,args)=>{
  calls.push({sql,args});
  const result=sql.includes("list_home")
   ?{activeRevision:1,activeConfig:SAFE_HOME,drafts:[]}
   :{id:c,version:1,state:"draft",publishedRevision:null};
  return {rows:[{result}]};
 }};
 registerHomeWorkflow(app,pool,async(_req,touch=true)=>{
  sessions.push(touch);
  return {identity,sessionId};
 },(_req,reply,status,code)=>reply.code(status).send({code}));
 const path="/home-workflow";
 const snapshot=await app.inject({url:path});
 assert.equal(snapshot.statusCode,200);
 const snapshotData=snapshot.json();
 assert.ok(isWorkflowSnapshot(snapshotData));
 assert.notEqual(snapshotData.context,b);
 const payload={context:snapshotData.context,action:"create",id:c,expectedVersion:0,note:""};
 const accepted=await app.inject({method:"POST",url:path,payload});
 assert.equal(accepted.statusCode,200);
 assert.deepEqual(calls[1].args.slice(0,4),[a,b,c,0]);
 assert.deepEqual(sessions,[true,false,true]);
 sessionId=c;
 const changed=await app.inject({method:"POST",url:path,payload});
 assert.equal(changed.statusCode,409);
 assert.equal(changed.json().code,"SESSION_CHANGED");
 assert.equal(calls.length,2);
 assert.deepEqual(sessions,[true,false,true,false]);
});
