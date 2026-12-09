import assert from "node:assert/strict";
assert.equal(process.getuid(), 1000);
const base = "http://127.0.0.1:3281";
const get = (route) => fetch(base + route, { signal: AbortSignal.timeout(5000), redirect: "manual" });
let health;
for (let i = 0; i < 35; i++) {
  try { health = await get("/api/healthz"); if (health.ok) break; } catch {}
  await new Promise((resolve) => setTimeout(resolve, 250));
}
assert.equal(health?.status, 200);
assert.deepEqual(await health.json(), { ready: true, generation: "rebuild-20261206-1820", service: "web" });
assert.equal(health.headers.get("cache-control"), "no-store");
const home = await get("/");
assert.equal(home.status, 200);
assert.equal(home.headers.get("x-content-type-options"), "nosniff");
const status = await get("/support/status");
assert.equal(status.status, 200);
assert.ok((await status.text()).includes("目前狀態未知"));
const login = await get("/login");
assert.equal(login.status, 200);
const privatePage = await get("/messages");
assert.ok([302,303,307,308].includes(privatePage.status));
assert.equal(new URL(privatePage.headers.get("location"), base).pathname, "/login");
assert.match(privatePage.headers.get("cache-control"), /no-store/);
for(const route of ["/cms/collaboration","/cms/system"]){
 const cms=await get(route);
 assert.ok([302,303,307,308].includes(cms.status),"CMS compiled route must redirect unauthenticated requests");
 assert.equal(new URL(cms.headers.get("location"),base).pathname,"/login");
 assert.match(cms.headers.get("cache-control"),/no-store/);
}
const privateApi = await get("/api/communication?view=settings");
assert.equal(privateApi.status, 401);
assert.equal((await privateApi.json()).code, "AUTH_REQUIRED");
assert.match(privateApi.headers.get("cache-control"), /no-store/);
const upstreamUnavailable = await get("/api/v1/service-status");
assert.equal(upstreamUnavailable.status, 503);
assert.equal(upstreamUnavailable.headers.get("cache-control"), "no-store");
const failure = await upstreamUnavailable.json();
assert.deepEqual(Object.keys(failure).sort(), ["code", "requestId"]);
assert.equal(failure.requestId, upstreamUnavailable.headers.get("x-request-id"));
const svg = await get("/pds/message.svg");
assert.equal(svg.status, 200);
assert.match(await svg.text(), /<svg/);
console.log(JSON.stringify({passed:true,uid:process.getuid(),node:process.version,releasePort:3281,checks:{health:200,home:200,statusPage:200,login:200,privatePage:privatePage.status,privateApi:401,disconnectedStatusBff:503,asset:200,cmsCompiledPages:2}}));
