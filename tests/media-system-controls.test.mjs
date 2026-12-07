import test from "node:test";
import assert from "node:assert/strict";
import {bindAudioSession,setAudioSessionState} from "../apps/web/lib/playback-system-controls.ts";

test("system actions use the requested handlers and release the owned controls",()=>{
 const actions=new Map();
 const session={playbackState:"none",setActionHandler:(action,handler)=>actions.set(action,handler)};
 const requests=[];
 const dispose=bindAudioSession(session,{play:()=>requests.push("play"),pause:()=>requests.push("pause")});
 assert.deepEqual([...actions.keys()],["play","pause"]);
 actions.get("play")();
 actions.get("pause")();
 assert.deepEqual(requests,["play","pause"]);
 setAudioSessionState(session,"playing");
 assert.equal(session.playbackState,"playing");
 dispose();
 assert.deepEqual([...actions.values()],[null,null]);
 assert.equal(session.playbackState,"none");
});

test("unsupported browsers and individual refused controls preserve the ordinary player",()=>{
 const handlers={play:()=>{},pause:()=>{}};
 assert.doesNotThrow(()=>bindAudioSession(undefined,handlers)());
 assert.doesNotThrow(()=>setAudioSessionState(undefined,"playing"));
 const updates=[];
 const session={
  setActionHandler(action,handler){
   if(action==="play")throw Error("unsupported action");
   updates.push([action,handler]);
  },
  set playbackState(_state){throw Error("unsupported property");},
 };
 const dispose=bindAudioSession(session,handlers);
 assert.doesNotThrow(()=>setAudioSessionState(session,"paused"));
 assert.doesNotThrow(dispose);
 assert.deepEqual(updates,[["pause",handlers.pause],["pause",null]]);
});
