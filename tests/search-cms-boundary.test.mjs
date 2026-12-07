import test from "node:test";
import assert from "node:assert/strict";
import {isSearchResultForQuery,parseSearchQuery,SEARCH_TYPES} from "../packages/platform-contract/search.ts";
import {isCmsOverviewForSpace} from "../packages/platform-contract/identity.ts";
const id="a".repeat(64);
const hit={kind:"language",id,routeKey:id,title:"Fixture",excerpt:"Fixture",category:"fixture",dialect:"Nanwang",publishedAt:null,score:1};
const envelope={schemaVersion:"1.1.0",generation:"rebuild-20261206-1820",scope:"public",total:1,page:1,limit:20,facets:Object.keys(SEARCH_TYPES).map(kind=>({kind,count:kind==="language"?1:0})),items:[hit]};
test("shared API/Web search validator binds kind, dialect, totals and exact requested page",()=>{
 const q=parseSearchQuery({kind:"language",dialect:"Nanwang"});assert.ok(isSearchResultForQuery(envelope,q));
 for(const r of [{...envelope,page:2},{...envelope,limit:10},{...envelope,items:[{...hit,dialect:"Jianhe"}]},{...envelope,total:2},{...envelope,items:[]},{...envelope,facets:envelope.facets.map(f=>f.kind==="news"?{...f,count:1}:f)}])assert.equal(isSearchResultForQuery(r,q),false);
 assert.equal(isSearchResultForQuery(envelope,parseSearchQuery({kind:"news"})),false);
 assert.ok(isSearchResultForQuery({...envelope,page:2,items:[]},parseSearchQuery({kind:"language",dialect:"Nanwang",page:"2"})));
});
const identity={id:"ab8da9a2-c4b5-41f6-a8e7-dbeadca21117",displayName:"Fixture",level:"totp",grants:[{role:"member",scope:"self"},{role:"system-operator",scope:"system"}],expiresAt:"2026-12-08T01:00:00Z",validationOnly:true};
const cms={space:"system",identity,records:[{name:"最近十分鐘實際監測紀錄",value:0}],configurationRevision:1,homeRevision:1};
test("CMS rejects wrong workspace, weak session, wrong role, unexpected and duplicate metrics",()=>{
 assert.ok(isCmsOverviewForSpace(cms,"system"));
 for(const x of [{...cms,space:"collaboration"},{...cms,identity:{...identity,level:"password"}},{...cms,identity:{...identity,grants:[{role:"member",scope:"self"}]}},{...cms,records:[]},{...cms,records:[...cms.records,...cms.records]},{...cms,records:[{name:"已核定公開首頁圖片",value:1}]}])assert.equal(isCmsOverviewForSpace(x,"system"),false);
 assert.equal(isCmsOverviewForSpace(cms,"collaboration"),false);
 const collab={...cms,space:"collaboration",identity:{...identity,grants:[{role:"content-editor",scope:"news"}]},records:[{name:"已核定公開首頁圖片",value:1}]};
 assert.ok(isCmsOverviewForSpace(collab,"collaboration"));
 assert.equal(isCmsOverviewForSpace(collab,"system"),false);
});
