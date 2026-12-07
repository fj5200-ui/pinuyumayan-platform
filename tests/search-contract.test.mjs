import test from "node:test";import assert from "node:assert/strict";
import {parseSearchQuery,parseTerms,highlightParts,hitHref,isSearchHit,isSearchResult,isSearchResultForQuery,isRelatedResult} from "../packages/platform-contract/search.ts";
const id="a".repeat(64),hit={kind:"language",id,routeKey:id,title:"ʼaputr",excerpt:"花朵",category:"epark",dialect:"Zhiben",publishedAt:"2026-12-07T03:00:00.000Z",score:350};
test("literal AND terms and quoted phrase with NFC, preserve indigenous marks",()=>{assert.deepEqual(parseTerms('  "文化 歷史"  ʼaputr  花朵 花朵 '),["文化 歷史","ʼaputr","花朵"]);assert.deepEqual(parseTerms("e\u0301"),["é"]);assert.deepEqual(parseTerms("a%_"),["a%_"]);assert.equal(parseTerms('"not closed'),null);assert.equal(parseTerms('a"b"'),null);assert.equal(parseTerms("a b c d e f g h i"),null);});
test("query bounds and scope reject private options",()=>{for(const x of [{limit:"51"},{page:"0"},{kind:"private"},{kind:"news",dialect:"Nanwang"},{includePrivate:"true"},{q:["x"]}])assert.equal(parseSearchQuery(x),null);assert.equal(parseSearchQuery({q:"花",dialect:"Jianhe"}).dialect,"Jianhe");});
test("strict safe links and source types",()=>{assert.ok(isSearchHit(hit));assert.equal(hitHref(hit),"/learn/dictionary/"+id);assert.equal(isSearchHit({...hit,routeKey:"https://example.com"}),false);assert.equal(isSearchHit({...hit,url:"/private"}),false);assert.equal(isSearchHit({...hit,dialect:null}),false);});
test("literal safe text highlighting keeps original text and regex symbols",()=>{const value='<script> (a+b) ʼaputr';const p=highlightParts(value,["a+b","ʼaputr"]);assert.equal(p.map(x=>x.text).join(""),value);assert.deepEqual(p.filter(x=>x.matched).map(x=>x.text),["a+b","ʼaputr"]);});
test("public counts, unique canonical identities and scoped relationships",()=>{const base={schemaVersion:"1.1.0",generation:"rebuild-20261206-1820",scope:"public"};const r={...base,total:1,page:1,limit:20,facets:["culture","places","language","events","news","knowledge"].map(kind=>({kind,count:kind==="language"?1:0})),items:[hit]};assert.ok(isSearchResult(r));assert.equal(isSearchResult({...r,scope:"validation"}),false);assert.equal(isSearchResult({...r,total:2,items:[hit,hit]}),false);assert.equal(isRelatedResult({...base,sourceKind:"language",sourceId:id,items:[{item:hit,reason:"reviewed"}]}),false);assert.ok(isRelatedResult({...base,sourceKind:"culture",sourceId:"b".repeat(64),items:[{item:hit,reason:"reviewed"}]}));});

test("NFC highlighting preserves decomposed spelling, combining marks and literal symbols",()=>{
 const source="原文 e\u0301 / A\u0301 / ʼaputr / (a+b) / 👩🏽‍💻";
 const pieces=highlightParts(source,["é","á","ʼaputr","a+b","👩"]);
 assert.equal(pieces.map(x=>x.text).join(""),source);
 assert.deepEqual(pieces.filter(x=>x.matched).map(x=>x.text),["e\u0301","A\u0301","ʼaputr","a+b","👩🏽‍💻"]);
 assert.deepEqual(highlightParts("é",["e"]),[{text:"é",matched:false}]);
});
test("reject cross-kind page hits exceeding their corresponding public facet",()=>{
 const q=parseSearchQuery({});const second={...hit,id:"b".repeat(64),routeKey:"b".repeat(64)};
 const facets=["culture","places","language","events","news","knowledge"].map(kind=>({kind,count:kind==="language"||kind==="culture"?1:0}));
 const r={schemaVersion:"1.1.0",generation:"rebuild-20261206-1820",scope:"public",total:2,page:1,limit:20,facets,items:[hit,second]};
 assert.ok(isSearchResult(r));assert.equal(isSearchResultForQuery(r,q),false);
});

test("quoted control characters fail before reaching the database; separators still work",()=>{
 assert.equal(parseTerms('"a\tb"'),null);
 assert.equal(parseSearchQuery({q:'"a\tb"'}),null);
 assert.deepEqual(parseTerms('a\tb'),["a","b"]);
 assert.deepEqual(parseTerms('"a b"'),["a b"]);
});
