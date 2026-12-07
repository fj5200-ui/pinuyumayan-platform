import test from "node:test";
import assert from "node:assert/strict";
import {readCmsOverview} from "../apps/api/src/cms-overview.ts";
const identity={id:"ab8da9a2-c4b5-41f6-a8e7-dbeadca21117",displayName:"Fixture",level:"totp",grants:[{role:"member",scope:"self"},{role:"system-operator",scope:"system"}],expiresAt:"2026-12-08T01:00:00Z",validationOnly:true};
const row={config_revision:"2",home_revision:"3",metric:"0"};
const db=(rows,calls=[])=>({query:async(sql)=>{calls.push(sql);return {rows};}});
test("real SQL projection reads only the selected workspace's metric",async()=>{
 const calls=[];const sys=await readCmsOverview(db([row],calls),"system",identity);
 assert.deepEqual(sys.records,[{name:"最近十分鐘實際監測紀錄",value:0}]);assert.equal(sys.configurationRevision,2);
 assert.match(calls[0],/monitoring\.service_observations/);assert.doesNotMatch(calls[0],/public_hero_assets/);
 const collab={...identity,grants:[{role:"member",scope:"self"},{role:"content-editor",scope:"news"}]};
 const co=await readCmsOverview(db([{...row,metric:"4"}],calls),"collaboration",collab);
 assert.deepEqual(co.records,[{name:"已核定公開首頁圖片",value:4}]);assert.doesNotMatch(calls[1],/service_observations/);
});
test("unavailable or malformed DB snapshots fail closed rather than rendering fabricated zero",async()=>{
 for(const bad of [null,undefined,"",false,"-1","1.0","9007199254740992",NaN]){
  await assert.rejects(readCmsOverview(db([{...row,metric:bad}]),"system",identity));
 }
 for(const rows of [[],[row,row],[{...row,config_revision:null}],[{...row,home_revision:"0"}]])await assert.rejects(readCmsOverview(db(rows),"system",identity));
 await assert.rejects(readCmsOverview(db([row]),"collaboration",identity));
});
