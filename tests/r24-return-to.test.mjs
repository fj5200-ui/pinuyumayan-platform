import test from "node:test";
import assert from "node:assert/strict";
import {RETURN_ROUTES,safeReturnTo} from "../packages/platform-contract/identity.ts";
const id="0f8065e1-8cc4-4282-b93b-54ec3fe3f46c";
const cursor="2026-12-07T12:00:00.000Z~h:"+id+":23";
test("notification login return preserves validated category and page",()=>{
 const expected="/notifications?"+new URLSearchParams({filter:"support",cursor});
 assert.equal(safeReturnTo(expected),expected);
 assert.equal(safeReturnTo("/notifications?cursor="+encodeURIComponent(cursor)+"&filter=support"),expected);
 assert.equal(safeReturnTo("/notifications?filter=all"),"/notifications");
 assert.equal(safeReturnTo("/notifications?filter=hidden"),"/notifications?filter=hidden");
 for(const route of RETURN_ROUTES)assert.equal(safeReturnTo(route),route);
});
test("notification login return rejects external, duplicate, malformed or unrelated destinations",()=>{
 for(const value of [
  null,{},["/notifications"],"https://outside.invalid/notifications?filter=support",
  "//outside.invalid/notifications","/notifications/../member?filter=support",
  "/notifications?filter=support#outside","/notifications?filter=system&filter=support",
  "/notifications?cursor="+encodeURIComponent(cursor)+"&cursor="+encodeURIComponent(cursor),
  "/notifications?filter=unknown","/notifications?filter=support&accountId="+id,
  "/notifications?filter=support&next=https://outside.invalid",
  "/notifications?filter=support&limit=50",
  "/notifications?cursor=2026-02-30T12:00:00.000Z~s:3",
  "/notifications?cursor=2026-12-07T12:00:00.000Z~h:invalid:1",
  "/notifications?filter="+"x".repeat(513),
 ])assert.equal(safeReturnTo(value),"/member",JSON.stringify(value));
});
