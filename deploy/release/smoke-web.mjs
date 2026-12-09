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
async function verifyLoginBoundary(route){
 const response=await get(route);
 let location=response.headers.get("location"),navigation="http-redirect";
 if(response.status===200){
  const html=await response.text();
  const refresh=html.match(/<meta id="__next-page-redirect" http-equiv="refresh" content="[0-9]+;url=([^"]+)"\/?>/);
  assert.ok(refresh,"streaming response must contain Next's login redirect metadata");
  location=refresh[1];
  assert.ok(html.includes("NEXT_REDIRECT;replace;"+location+";307;"));
  assert.equal(html.includes('class="content communication-page"'),false);
  assert.equal(html.includes('class="admin-frame"'),false);
  navigation="streamed-login-redirect";
 }else assert.ok([302,303,307,308].includes(response.status));
 assert.ok(location);
 const target=new URL(location,base);
 assert.equal(target.origin,base);
 assert.equal(target.pathname,"/login");
 assert.equal(target.searchParams.get("next"),route);
 assert.match(response.headers.get("cache-control"),/no-store/);
 return {status:response.status,navigation};
}
const privatePage=await verifyLoginBoundary("/messages");
const cmsChecks=[];
for(const route of ["/cms/collaboration","/cms/system"]){
 cmsChecks.push({route,...await verifyLoginBoundary(route)});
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
console.log(JSON.stringify({passed:true,uid:process.getuid(),node:process.version,releasePort:3281,checks:{health:200,home:200,statusPage:200,login:200,privatePage,privateApi:401,disconnectedStatusBff:503,asset:200,cmsCompiledPages:cmsChecks}}));
