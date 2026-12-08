import test from "node:test";import assert from "node:assert/strict";
import {isPasskeyOptionsReceipt,isPasskeyRegisteredReceipt,isPasskeyLoginReceipt,isDeviceListReceipt,isDeviceDecisionReceipt,isDeviceLabelInput,isDeviceActionInput,isPasskeyLoginInput} from "../packages/platform-contract/identity.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
const G=GENERATION,CH="c".repeat(64),CRED="d".repeat(48),TOKEN="a".repeat(43);
test("passkey options receipt contract",()=>{
 const ok={schemaVersion:"1.0.0",generation:G,purpose:"register",challenge:CH,rpId:"pinuyumayan.tw",timeout:60000};
 assert.equal(isPasskeyOptionsReceipt(ok),true);
 assert.equal(isPasskeyOptionsReceipt({...ok,purpose:"login"}),true);
 assert.equal(isPasskeyOptionsReceipt({...ok,timeout:1000}),false);
 assert.equal(isPasskeyOptionsReceipt({...ok,challenge:"short"}),false);
 assert.equal(isPasskeyOptionsReceipt({...ok,extra:1}),false);
 assert.equal(isPasskeyOptionsReceipt({...ok,purpose:"sudo"}),false);
 assert.equal(isPasskeyOptionsReceipt(null),false);
});
test("passkey registered receipt contract",()=>{
 const ok={schemaVersion:"1.0.0",generation:G,status:"registered",credentialId:CRED,deviceLabel:"筆電"};
 assert.equal(isPasskeyRegisteredReceipt(ok),true);
 assert.equal(isPasskeyRegisteredReceipt({...ok,deviceLabel:null}),true);
 assert.equal(isPasskeyRegisteredReceipt({...ok,status:"failed"}),false);
 assert.equal(isPasskeyRegisteredReceipt({...ok,credentialId:"short"}),false);
 assert.equal(isPasskeyRegisteredReceipt({...ok,extra:1}),false);
});
test("passkey login receipt contract",()=>{
 const ok={schemaVersion:"1.0.0",generation:G,level:"passkey",token:TOKEN+"b".repeat(53),expiresIn:28800};
 assert.equal(isPasskeyLoginReceipt(ok),true);
 assert.equal(isPasskeyLoginReceipt({...ok,level:"password"}),false);
 assert.equal(isPasskeyLoginReceipt({...ok,expiresIn:60}),false);
 assert.equal(isPasskeyLoginReceipt({...ok,token:"short"}),false);
 assert.equal(isPasskeyLoginReceipt({...ok,extra:1}),false);
});
test("device list receipt contract",()=>{
 const d={id:"req-1",kind:"request",label:"手機",status:"pending",requestedAt:"2026-12-08T00:00:00Z",lastUsedAt:null};
 const ok={schemaVersion:"1.0.0",generation:G,devices:[d]};
 assert.equal(isDeviceListReceipt(ok),true);
 assert.equal(isDeviceListReceipt({...ok,devices:[{...d,kind:"passkey",status:"active"}]}),true);
 assert.equal(isDeviceListReceipt({...ok,devices:[{...d,status:"bogus"}]}),false);
 assert.equal(isDeviceListReceipt({...ok,devices:[{...d,extra:1}]}),false);
 assert.equal(isDeviceListReceipt({...ok,devices:"x"}),false);
 assert.equal(isDeviceListReceipt({schemaVersion:"1.0.0",generation:G}),false);
});
test("device decision receipt and inputs",()=>{
 const ok={schemaVersion:"1.0.0",generation:G,deviceId:"x".repeat(8),status:"approved"};
 assert.equal(isDeviceDecisionReceipt(ok),true);
 assert.equal(isDeviceDecisionReceipt({...ok,status:"revoked"}),true);
 assert.equal(isDeviceDecisionReceipt({...ok,status:"pending"}),false);
 assert.equal(isDeviceDecisionReceipt({...ok,extra:1}),false);
 assert.equal(isDeviceLabelInput({label:"辦公室桌機"}),true);
 assert.equal(isDeviceLabelInput({label:""}),false);
 assert.equal(isDeviceLabelInput({label:"x".repeat(121)}),false);
 assert.equal(isDeviceLabelInput({label:"x",extra:1}),false);
 assert.equal(isDeviceActionInput({stepUpToken:TOKEN}),true);
 assert.equal(isDeviceActionInput({stepUpToken:"short"}),false);
 assert.equal(isDeviceActionInput({stepUpToken:TOKEN,extra:1}),false);
});
test("passkey login input contract (real authenticator assertion shape)",()=>{
 // WebAuthn L3 登入斷言：clientDataJSON+authenticatorData+signature 必要；userHandle 可為 null。
 const c={id:CRED,rawId:CRED,type:"public-key",response:{clientDataJSON:"x",authenticatorData:"y",signature:"z",userHandle:null}};
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:c}),true);
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:{...c,response:{...c.response,userHandle:"u"}}}),true);
 // 註冊形狀（attestationObject）不得通過登入守衛。
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:{id:CRED,rawId:CRED,type:"public-key",response:{clientDataJSON:"x",attestationObject:"y"}}}),false);
 // 缺任何必要欄位皆拒絕。
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:{...c,response:{clientDataJSON:"x",authenticatorData:"y",userHandle:null}}}),false);
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:{...c,response:{clientDataJSON:"x",signature:"z",userHandle:null}}}),false);
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:{...c,response:{}}}),false);
 assert.equal(isPasskeyLoginInput({identifier:"",credential:c}),false);
 assert.equal(isPasskeyLoginInput({identifier:"user@pinuyumayan.tw",credential:{...c,extra:1}}),false);
});
