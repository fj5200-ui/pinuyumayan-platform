import test from "node:test";import assert from "node:assert/strict";
import {isStepUpInput,isStepUpReceipt,isRecoveryStatus,isRecoveryCodesReceipt,isSessionLabelInput,isRecoveryCodeFormat,normalizeRecoveryCode,isLoginInput} from "../packages/platform-contract/identity.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
const TOKEN="a".repeat(43);
test("step-up input and receipt contracts",()=>{
 assert.equal(isStepUpInput({password:"correct-horse-battery",purpose:"recovery-view"}),true);
 assert.equal(isStepUpInput({password:"correct-horse-battery",purpose:"sudo"}),false);
 assert.equal(isStepUpInput({password:"short",purpose:"recovery-view"}),false);
 assert.equal(isStepUpInput({password:"correct-horse-battery"}),false);
 const receipt={schemaVersion:"1.0.0",generation:GENERATION,token:TOKEN,expiresIn:300};
 assert.equal(isStepUpReceipt(receipt),true);
 assert.equal(isStepUpReceipt({...receipt,expiresIn:30}),false);
 assert.equal(isStepUpReceipt({...receipt,extra:1}),false);
 assert.equal(isStepUpReceipt({...receipt,token:"short"}),false);
});
test("recovery code format and normalization",()=>{
 assert.equal(isRecoveryCodeFormat("ABCD-2345"),true);
 assert.equal(isRecoveryCodeFormat("abcd-2345"),true);
 assert.equal(isRecoveryCodeFormat("ABCD2345"),true);
 assert.equal(isRecoveryCodeFormat("ABI1-2345"),false);
 assert.equal(isRecoveryCodeFormat("ABC-2345"),false);
 assert.equal(normalizeRecoveryCode("abcd-2345"),"ABCD2345");
 assert.equal(normalizeRecoveryCode("a b c d 2345"),"ABCD2345");
});
test("recovery status and codes receipts",()=>{
 assert.equal(isRecoveryStatus({schemaVersion:"1.0.0",generation:GENERATION,remaining:10,generatedAt:null}),true);
 assert.equal(isRecoveryStatus({schemaVersion:"1.0.0",generation:GENERATION,remaining:0,generatedAt:"2026-12-08T08:00:00.000Z"}),true);
 assert.equal(isRecoveryStatus({schemaVersion:"1.0.0",generation:GENERATION,remaining:11,generatedAt:null}),false);
 assert.equal(isRecoveryStatus({schemaVersion:"1.0.0",generation:GENERATION,remaining:3}),false);
 const codes=Array.from({length:10},(_,i)=>"AB2"+"23456789AB"[i]+"-2345");
 assert.equal(isRecoveryCodesReceipt({schemaVersion:"1.0.0",generation:GENERATION,codes}),true);
 assert.equal(isRecoveryCodesReceipt({schemaVersion:"1.0.0",generation:GENERATION,codes:codes.slice(0,9)}),false);
 assert.equal(isRecoveryCodesReceipt({schemaVersion:"1.0.0",generation:GENERATION,codes:codes.map(c=>c+"X")}),false);
});
test("session label input contract",()=>{
 assert.equal(isSessionLabelInput({sessionId:"0b8f7e21-1c2d-4e5f-8a9b-0c1d2e3f4a5b",label:"桌面瀏覽器"}),true);
 assert.equal(isSessionLabelInput({sessionId:"0b8f7e21-1c2d-4e5f-8a9b-0c1d2e3f4a5b",label:""}),false);
 assert.equal(isSessionLabelInput({sessionId:"nope",label:"手機"}),false);
 assert.equal(isSessionLabelInput({sessionId:"0b8f7e21-1c2d-4e5f-8a9b-0c1d2e3f4a5b",label:"x".repeat(41)}),false);
 assert.equal(isSessionLabelInput({sessionId:"0b8f7e21-1c2d-4e5f-8a9b-0c1d2e3f4a5b",label:"  x  "}),false);
});
test("login input accepts recovery-code variant",()=>{
 assert.equal(isLoginInput({identifier:"user@example.com",recoveryCode:"ABCD-2345"}),true);
 assert.equal(isLoginInput({identifier:"user@example.com",recoveryCode:"ABI1-OOL0"}),false);
 assert.equal(isLoginInput({identifier:"user@example.com",password:"correct-horse-battery"}),true);
 assert.equal(isLoginInput({identifier:"user@example.com",recoveryCode:"ABCD-2345",password:"correct-horse-battery"}),false);
});
test("recovery code alphabet accepts every generated symbol in either case and rejects lookalikes",()=>{
 for(const c of "23456789ABCDEFGHJKMNPQRSTUVWXYZ"){
  assert.equal(isRecoveryCodeFormat(c.repeat(4)+"-2345"),true);
  assert.equal(isRecoveryCodeFormat(c.toLowerCase().repeat(4)+"-2345"),true);
 }
 for(const c of "01ILOilo")assert.equal(isRecoveryCodeFormat(c.repeat(4)+"-2345"),false);
 assert.equal(isRecoveryCodeFormat("ABCD-2345\n"),false);
});
test("recovery consumption uses a keyed, account-bound normalized digest",async()=>{
 const {deriveRecoveryKey,consumeRecoveryCode}=await import("../apps/api/src/identity-recovery.ts");
 const key=deriveRecoveryKey(Buffer.alloc(32,1)),other=deriveRecoveryKey(Buffer.alloc(32,2));
 let hash="";
 const db={query:async(_sql,params)=>{hash=params[1];return {rowCount:1};}};
 assert.equal(await consumeRecoveryCode(db,"a","ABCD-2345",key),true);
 const first=hash;
 await consumeRecoveryCode(db,"a","abcd2345",key);assert.equal(hash,first);
 await consumeRecoveryCode(db,"b","ABCD-2345",key);assert.notEqual(hash,first);
 await consumeRecoveryCode(db,"a","ABCD-2345",other);assert.notEqual(hash,first);
});
