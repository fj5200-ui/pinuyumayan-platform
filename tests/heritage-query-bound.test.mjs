import test from "node:test";
import assert from "node:assert/strict";
import {matchesHeritageQuery,parseHeritageQuery} from "../packages/platform-contract/heritage.ts";
import {LICENSES} from "../packages/platform-contract/rights.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
const code="CC-BY-4.0";
const rights={code,rawLabel:code,version:LICENSES[code].version,officialUri:LICENSES[code].uri,labelState:"verified",sourceTitle:"Fixture source",sourceUri:"https://example.com/source",provider:"Fixture",creator:"Fixture",rightsHolder:null,attribution:"Fixture attribution",sourceVersion:"fixture-v1",adaptation:"none",modificationNote:null,rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:true};
const item={id:"a".repeat(64),kind:"places",title:"Fixture",indigenousTitle:null,category:"facility",summary:"Fixture",body:[],tribes:[],area:"Fixture",visibility:"precise",point:[121,23],rights,publishedAt:"2026-12-07T03:00:00Z"};
const q=parseHeritageQuery("places",{category:"facility",bbox:"120.8,22.6,121.3,23.1",limit:"2"});
const valid={schemaVersion:"1.0.0",generation:GENERATION,kind:"places",total:1,page:1,limit:2,items:[item]};
test("query-bound heritage response",()=>{
 assert.ok(matchesHeritageQuery(valid,"places",q));
 for(const result of [{...valid,page:2},{...valid,limit:1},{...valid,total:2},{...valid,total:2,items:[item,item]},{...valid,items:[{...item,category:"village"}]},{...valid,items:[{...item,point:[121.4,23]}]},{...valid,items:[{...item,visibility:"approximate",point:null}]}])assert.equal(matchesHeritageQuery(result,"places",q),false);
 assert.ok(matchesHeritageQuery({...valid,page:2,items:[]},"places",{...q,page:2}));
});
