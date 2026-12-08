import test from "node:test";import assert from "node:assert/strict";
import {isRegisterInput,isOtpResendInput,isOtpVerifyInput,isRegisterStarted,isRegisterVerified,isEmailIdentifier} from "../packages/platform-contract/identity.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
const validRegister={identifier:"member@example.com",password:"correct-horse-battery",displayName:"族名 測試",acceptTerms:true};
test("register input accepts valid real-email registration",()=>{
 assert.equal(isRegisterInput(validRegister),true);
});
test("register input rejects wrong keys and shapes",()=>{
 assert.equal(isRegisterInput({...validRegister,extra:1}),false);
 assert.equal(isRegisterInput({identifier:validRegister.identifier,password:validRegister.password,displayName:validRegister.displayName}),false);
 assert.equal(isRegisterInput({...validRegister,acceptTerms:"yes"}),false);
 assert.equal(isRegisterInput(null),false);
 assert.equal(isRegisterInput(42),false);
 assert.equal(isRegisterInput([validRegister]),false);
});
test("register input rejects weak or malformed credentials",()=>{
 assert.equal(isRegisterInput({...validRegister,password:"short"}),false);
 assert.equal(isRegisterInput({...validRegister,password:"x".repeat(129)}),false);
 assert.equal(isRegisterInput({...validRegister,identifier:"not-an-email"}),false);
 assert.equal(isRegisterInput({...validRegister,identifier:"UPPER@EXAMPLE.COM"}),false);
 assert.equal(isRegisterInput({...validRegister,displayName:""}),false);
 assert.equal(isRegisterInput({...validRegister,displayName:"  "}),false);
 assert.equal(isRegisterInput({...validRegister,displayName:"x".repeat(81)}),false);
 assert.equal(isRegisterInput({...validRegister,displayName:"a\nb"}),false);
});
test("email identifier contract",()=>{
 assert.equal(isEmailIdentifier("a.b+c@sub.domain.example"),true);
 assert.equal(isEmailIdentifier("member@example.com"),true);
 assert.equal(isEmailIdentifier("member@localhost"),false);
 assert.equal(isEmailIdentifier("member@single"),false);
 assert.equal(isEmailIdentifier(123),false);
 assert.equal(isEmailIdentifier(""),false);
 assert.equal(isEmailIdentifier("x".repeat(118)+"@x.co"),false);
});
test("otp resend and verify input contracts",()=>{
 assert.equal(isOtpResendInput({identifier:"member@example.com"}),true);
 assert.equal(isOtpResendInput({identifier:"member@example.com",code:"123456"}),false);
 assert.equal(isOtpVerifyInput({identifier:"member@example.com",code:"123456"}),true);
 assert.equal(isOtpVerifyInput({identifier:"member@example.com",code:"12345"}),false);
 assert.equal(isOtpVerifyInput({identifier:"member@example.com",code:"1234567"}),false);
 assert.equal(isOtpVerifyInput({identifier:"member@example.com",code:"12a456"}),false);
 assert.equal(isOtpVerifyInput({code:"123456"}),false);
});
test("register envelopes bind generation and shape exactly",()=>{
 assert.equal(isRegisterStarted({schemaVersion:"1.0.0",generation:GENERATION,resendAfter:60}),true);
 assert.equal(isRegisterStarted({schemaVersion:"1.0.0",generation:GENERATION,resendAfter:5}),false);
 assert.equal(isRegisterStarted({schemaVersion:"1.0.0",generation:"other",resendAfter:60}),false);
 assert.equal(isRegisterStarted({schemaVersion:"1.0.0",generation:GENERATION,resendAfter:60,otp:"123456"}),false);
 assert.equal(isRegisterVerified({schemaVersion:"1.0.0",generation:GENERATION,verified:true}),true);
 assert.equal(isRegisterVerified({schemaVersion:"1.0.0",generation:GENERATION,verified:false}),false);
 assert.equal(isRegisterVerified({schemaVersion:"1.0.0",generation:GENERATION,verified:true,token:"x"}),false);
});

test("registration OTP hashes are keyed and bind the identifier and code",async()=>{
 const {deriveRegistrationOtpKey,registrationOtpHash}=await import("../apps/api/src/identity-register.ts");
 const key=deriveRegistrationOtpKey(Buffer.alloc(32,7)), other=deriveRegistrationOtpKey(Buffer.alloc(32,8));
 const expected=registrationOtpHash(key,"member@example.com","123456");
 assert.match(expected,/^[a-f0-9]{64}$/);
 assert.equal(registrationOtpHash(key,"member@example.com","123456"),expected);
 assert.notEqual(registrationOtpHash(key,"other@example.com","123456"),expected);
 assert.notEqual(registrationOtpHash(key,"member@example.com","123457"),expected);
 assert.notEqual(registrationOtpHash(other,"member@example.com","123456"),expected);
});
test("log-only mail configuration never reports an accepted delivery",async()=>{
 const {deliverMail}=await import("../apps/api/src/mail-delivery.ts");
 const previous=process.env.MAIL_PROVIDERS;process.env.MAIL_PROVIDERS="log";
 const records=[];
 try{
  const r=await deliverMail({query:async(_sql,params)=>{records.push(params);return {rows:[]};}},{purpose:"register-otp",recipient:"member@example.com",requestId:"fixture",subject:"fixture",text:"fixture"});
  assert.notEqual(r.status,"accepted");assert.ok(records.length>0);assert.ok(records.every(x=>x[4]!=="accepted"));assert.equal(records[0][4],"skipped");
 }finally{if(previous===undefined)delete process.env.MAIL_PROVIDERS;else process.env.MAIL_PROVIDERS=previous;}
});
