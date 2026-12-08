import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {isRecoveryGenerateInput} from "../packages/platform-contract/identity.ts";
const doc=JSON.parse(readFileSync(new URL("../contracts/openapi.json",import.meta.url),"utf8"));
test("registration and recovery endpoints publish BFF and session boundaries and strict request schemas",()=>{
 for(const [suffix,input,auth] of [["register","RegisterInput",false],["register/resend","OtpResendInput",false],["register/verify","OtpVerifyInput",false],["auth/step-up","StepUpInput",true],["account/recovery/generate","RecoveryGenerateInput",true],["sessions/label","SessionLabelInput",true]]){
  const op=doc.paths["/api/v1/identity/"+suffix].post;
  assert.deepEqual(op.security,[auth?{InternalBff:[],MemberSession:[]}:{InternalBff:[]}]);
  assert.equal(op.requestBody.content["application/json"].schema.$ref,"#/components/schemas/"+input);
  assert.equal(doc.components.schemas[input].additionalProperties,false);
  assert.equal(op.responses["200"].headers["Cache-Control"].schema.const,"private, no-store");
 }
 assert.deepEqual(doc.paths["/api/v1/identity/account/recovery/status"].get.security,[{InternalBff:[],MemberSession:[]}]);
});
test("recovery generation accepts only exact token body",()=>{
 const token="a".repeat(43);
 assert.equal(isRecoveryGenerateInput({stepUpToken:token}),true);
 for(const body of [null,{},[],{stepUpToken:token,accountId:"other"},{stepUpToken:token+"x"},{stepUpToken:43}])assert.equal(isRecoveryGenerateInput(body),false);
});
