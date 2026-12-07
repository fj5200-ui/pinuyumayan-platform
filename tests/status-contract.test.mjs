import test from "node:test";
import assert from "node:assert/strict";
import {snapshotFromRows,isStatusSnapshot,SERVICES,GENERATION} from "../packages/platform-contract/status.ts";
import {getServiceStatus,ApiError} from "../packages/platform-contract/client.ts";
const now=new Date("2026-12-07T00:00:00.000Z");
const good={id:"web",state:"operational",detail:"readiness_passed",checkedAt:new Date(now.getTime()-1000)};
test("unmonitored services never become healthy",()=>{const s=snapshotFromRows([good],now);assert.equal(s.services.length,10);assert.equal(s.services.filter(r=>r.state==="operational").length,1);assert.equal(s.services.filter(r=>r.state==="unknown").length,9);assert.ok(isStatusSnapshot(s));});
test("stale, future and invalid observations degrade to unknown",()=>{for(const offset of [-121000,6000,NaN]){const s=snapshotFromRows([{...good,checkedAt:new Date(now.getTime()+offset)}],now);assert.equal(s.services[0].state,"unknown");assert.ok(isStatusSnapshot(s));}});
test("duplicate IDs, extra private fields, wrong generation rejected",()=>{const s=snapshotFromRows([good],now);for(const other of [{...s,generation:"legacy"},{...s,secret:"do not expose"},{...s,services:[s.services[0],...s.services.slice(0,-1)]}])assert.equal(isStatusSnapshot(other),false);});
test("API client accepts contract only and preserves upstream request ID on error",async()=>{const s=snapshotFromRows([good],now);assert.deepEqual(await getServiceStatus("http://test",{fetchImpl:async()=>Response.json(s)}),s);await assert.rejects(getServiceStatus("http://test",{fetchImpl:async()=>Response.json({bad:true},{headers:{"x-request-id":"req-1"}})}),e=>e instanceof ApiError&&e.status===502&&e.requestId==="req-1");});
test("timeout, abort and HTTP failure cannot become normal status",async()=>{await assert.rejects(getServiceStatus("http://test",{fetchImpl:async()=>{throw new Error("network error");}}),e=>e.status===503);const c=new AbortController();c.abort();await assert.rejects(getServiceStatus("http://test",{signal:c.signal,fetchImpl:async()=>{throw c.signal.reason;}}));await assert.rejects(getServiceStatus("http://test",{fetchImpl:async()=>Response.json({},{status:503})}),e=>e.status===503);});

import {formatMonitoringTime} from "../packages/pds-foundation/taipei-time.ts";
test("SSR and browser use a deterministic Taipei timestamp",()=>{assert.equal(formatMonitoringTime("2026-12-07T00:30:09.123Z"),"2026/12/07 08:30:09");assert.equal(formatMonitoringTime("2026-12-06T16:00:00.000Z"),"2026/12/07 00:00:00");assert.equal(formatMonitoringTime(null),"尚無有效紀錄");});
test("valid upstream request ID can be preserved by the BFF",async()=>{const s=snapshotFromRows([good],now);let id;await getServiceStatus("http://test",{fetchImpl:async()=>Response.json(s,{headers:{"x-request-id":"abc-123"}}),onRequestId:r=>{id=r}});assert.equal(id,"abc-123");});
