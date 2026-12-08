import assert from "node:assert/strict";
import {test} from "node:test";
import {heritageClusterQueryString,parseHeritageClusterQuery,parseHeritageQuery} from "../packages/platform-contract/heritage.ts";
import {heritageMapCellBounds,heritageMapLink,heritageMapViewport} from "../apps/web/lib/heritage-map.ts";

const query={q:"卑南",category:"village",page:3,limit:6};

test("map requests carry the same filters and a viewport without paging the pins",()=>{
 const viewport=heritageMapViewport(query);
 const params=Object.fromEntries(new URLSearchParams(heritageClusterQueryString(viewport)));
 assert.deepEqual(params,{q:"卑南",category:"village",bbox:"118,21.8,122.2,26.4",grid:"4"});
 assert.deepEqual(parseHeritageClusterQuery(params),viewport);
});

test("cell bounds follow the server's west-to-east columns and south-to-north rows",()=>{
 const viewport=heritageMapViewport({...query,bbox:[120,22,124,26]});
 assert.deepEqual(heritageMapCellBounds(viewport,{column:0,row:0}),[120,22,121,23]);
 assert.deepEqual(heritageMapCellBounds(viewport,{column:1,row:2}),[121,24,122,25]);
 assert.deepEqual(heritageMapCellBounds(viewport,{column:3,row:3}),[123,25,124,26]);
 const fractional=heritageMapViewport({...query,bbox:[120.111111111111,22.555555555555,120.123456789987,22.987654321123]});
 const last=heritageMapCellBounds(fractional,{column:3,row:3});
 assert.deepEqual(last.slice(2),fractional.bbox.slice(2));
 assert.deepEqual(heritageMapCellBounds(fractional,{column:0,row:0}).slice(0,2),fractional.bbox.slice(0,2));
});

test("drilling and returning to the overview preserve filters and reset the page",()=>{
 const bbox=[120,22,121,23];
 const link=new URL(heritageMapLink(query,bbox),"https://example.com");
 assert.equal(link.hash,"#place-map");
 assert.deepEqual(parseHeritageQuery("places",Object.fromEntries(link.searchParams)),{...query,page:1,bbox});
 const overview=new URL(heritageMapLink({...query,bbox}),"https://example.com");
 assert.deepEqual(parseHeritageQuery("places",Object.fromEntries(overview.searchParams)),{...query,page:1});
});

test("a near-point viewport retains its list instead of offering unbounded zoom",()=>{
 const viewport=heritageMapViewport({...query,bbox:[121,22,121.0000002,22.0000002]});
 assert.equal(heritageMapCellBounds(viewport,{column:0,row:0}),undefined);
});
