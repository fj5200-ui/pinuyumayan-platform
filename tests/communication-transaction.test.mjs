import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {registerCommunication,communicationContext} from '../apps/api/src/communication.ts';
const account='0f8065e1-8cc4-4282-b93b-54ec3fe3f46c',session='aef8065e-8cc4-4282-b93b-54ec3fe3f46c',id='aff8065e-8cc4-4282-b93b-54ec3fe3f46c';
const command={context:communicationContext(session),action:'send',id,clientId:account,text:'private message never included in audit'};
async function scenario({receipt={changed:true,conversationId:id,messageSeq:'12'},failAudit=false}={},verify){
 const app=Fastify(),statements=[],audit=[];let released=false;
 const client={query:async(sql,args)=>{statements.push(sql);if(sql.startsWith('SELECT platform_communication.mutate'))return {rows:[{result:receipt}]};if(sql.startsWith('INSERT INTO identity.audit')){audit.push(args);if(failAudit)throw Error('isolated audit failure');}return {rows:[]};},release(){released=true;}};
 registerCommunication(app,{connect:async()=>client,query:client.query},async()=>({identity:{id:account},sessionId:session}),(q,r,status,code)=>r.code(status).send({code,requestId:q.id}));
 try{const response=await app.inject({method:'POST',url:'/member/communication',payload:command});await verify({response,statements,audit,released});}finally{await app.close();}
}
test('communication writes are committed with an actor/session audit that excludes message content',async()=>{
 await scenario({},({response,statements,audit,released})=>{assert.equal(response.statusCode,200);assert.equal(statements[0],'BEGIN');assert.equal(statements.at(-1),'COMMIT');assert.equal(audit.length,1);assert.deepEqual(audit[0].slice(0,3),['communication_message_saved',account,session]);assert.equal(audit[0].length,4);assert.ok(!JSON.stringify(audit).includes(command.text));assert.ok(released);});
});
test('a changed message is rolled back when its audit cannot be written',async()=>{
 await scenario({failAudit:true},({response,statements,released})=>{assert.equal(response.statusCode,503);assert.equal(statements.at(-1),'ROLLBACK');assert.ok(!statements.includes('COMMIT'));assert.ok(released);assert.ok(!response.body.includes(command.text));});
});
test('an invalid database receipt cannot be committed before contract validation',async()=>{
 await scenario({receipt:{changed:true,conversationId:id,messageSeq:null}},({response,statements,audit,released})=>{assert.equal(response.statusCode,503);assert.equal(statements.at(-1),'ROLLBACK');assert.ok(!statements.includes('COMMIT'));assert.equal(audit.length,0);assert.ok(released);});
});
test('idempotent unchanged retry does not write a duplicate state-change audit',async()=>{
 await scenario({receipt:{changed:false,conversationId:id,messageSeq:'12'}},({response,statements,audit,released})=>{assert.equal(response.statusCode,200);assert.equal(response.json().changed,false);assert.equal(audit.length,0);assert.equal(statements.at(-1),'COMMIT');assert.ok(released);});
});
