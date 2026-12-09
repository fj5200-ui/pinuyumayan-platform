// Z1-01 (V3.2 Batch 2): frozen OpenAPI contract vs actual Fastify route registrations.
// Frozen contract: contracts/openapi.json — OpenAPI 3.1.0, info.version 1.0.0,
// 49 paths / 61 operations. server.ts boots a DB-backed Fastify app, so this test
// parses the registration call sites (server.ts + the identity.ts mount blocks)
// instead of importing the server. It fails loudly on any unmapped register
// function, any unaccounted route literal, any missing contract operation, and any
// extra route that is not on the documented EXTRA allowlist below — so future
// wiring changes cannot slip past it. No DB, no network, no node_modules.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";

const root = new URL("../", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), "utf8");
const SRC = "apps/api/src/";
const METHODS = ["get", "post", "put", "patch", "delete"];
const METHOD_ALT = METHODS.join("|");
// Route receivers in apps/api/src are only the Fastify instance names `app` and
// `a`. Any other `x.get("/...")` (e.g. fetch Headers.get) is not a route; the
// test asserts below that no other receiver registers a path.
const LITERAL_RE = new RegExp(`\\b(?:app|a)\\.(${METHOD_ALT})\\(\\s*"([^"]*)"`, "g");
const TEMPLATE_RE = new RegExp(`\\b(?:app|a)\\.(${METHOD_ALT})\\(\\s*"([^"]*)"\\s*\\+\\s*(\\w+)(?:\\s*\\+\\s*"([^"]*)")?`, "g");
const OTHER_RE = new RegExp(`\\b(?!app\\b|a\\b)(\\w+)\\.(${METHOD_ALT})\\(\\s*"([^"]*)"`, "g");

// One register function delegates its routes to another (no routes of its own).
// registerNativeCommunication just re-uses registerCommunication under /api/v1/native.
const DELEGATES = {registerNativeCommunication: ["registerCommunication"]};

// Routes registered in code but deliberately NOT in the frozen 49-path public
// contract. Each entry needs a reason; an unlisted extra fails the test.
// Genuine design decision (Batch 2 finding) — flagged for MAIN, code left as-is.
const EXTRA = new Map([
  ["GET /healthz", "Ops readiness probe in server.ts, not a versioned public API path."],
  ["GET /geo/tribes", "Public geo read service mounted at root (registerGeoPublic), outside /api/v1 versioning."],
  ["GET /geo/places", "Public geo read service mounted at root (registerGeoPublic), outside /api/v1 versioning."],
  ["GET /geo/layers", "Public geo read service mounted at root (registerGeoPublic), outside /api/v1 versioning."],
  ["GET /heritage/index", "Public heritage index face mounted at root (registerHeritageIndex), not in contract."],
  ["GET /heritage/publications/{id}/badges", "Public heritage badge read mounted at root, not in contract."],
  ["GET /api/v1/identity/member/notifications/unread", "Realtime notification channel; registered, not in frozen contract."],
  ["GET /api/v1/identity/member/notifications/poll", "Realtime notification channel; registered, not in frozen contract."],
  ["GET /api/v1/identity/member/notifications/push", "Realtime notification channel; registered, not in frozen contract."],
  ["POST /api/v1/identity/member/notifications/push", "Realtime notification channel; registered, not in frozen contract."],
  ["DELETE /api/v1/identity/member/notifications/push", "Realtime notification channel; registered, not in frozen contract."],
  ["GET /api/v1/identity/search-governance", "Private search-governance read; registered, not in frozen contract."],
  ["POST /api/v1/identity/register/passkey/options", "Passkey registration; registered, not in frozen contract."],
  ["POST /api/v1/identity/register/passkey", "Passkey registration; registered, not in frozen contract."],
  ["POST /api/v1/identity/login/passkey/options", "Passkey login; registered, not in frozen contract."],
  ["POST /api/v1/identity/login/passkey", "Passkey login; registered, not in frozen contract."],
  ["GET /api/v1/identity/member/devices", "Passkey device management; registered, not in frozen contract."],
  ["POST /api/v1/identity/member/devices", "Passkey device management; registered, not in frozen contract."],
  ["GET /api/v1/identity/admin/members", "Admin member management; registered, not in frozen contract."],
  ["GET /api/v1/identity/admin/members/{id}", "Admin member management; registered, not in frozen contract."],
  ["POST /api/v1/identity/admin/members/{id}/active", "Admin member management; registered, not in frozen contract."],
  ["POST /api/v1/identity/admin/members/{id}/roles", "Admin member management; registered, not in frozen contract."],
  ["DELETE /api/v1/identity/admin/members/{id}/roles/{grantId}", "Admin member management; registered, not in frozen contract."],
  ["GET /api/v1/identity/admin/audit", "Admin audit read; registered, not in frozen contract."],
  ["POST /api/v1/identity/heritage/admin/badges", "Heritage badge admin; registered, not in frozen contract."],
  ["GET /api/v1/identity/heritage/admin/badges", "Heritage badge admin; registered, not in frozen contract."],
  ["POST /api/v1/identity/heritage/admin/badges/{badgeId}/grants", "Heritage badge admin; registered, not in frozen contract."],
  ["POST /api/v1/identity/heritage/admin/badge-grants/{grantId}/revoke", "Heritage badge admin; registered, not in frozen contract."],
  ["GET /api/v1/native/member/communication", "Native-app communication under /api/v1/native; not in frozen contract."],
  ["POST /api/v1/native/member/communication", "Native-app communication under /api/v1/native; not in frozen contract."],
  ["POST /api/v1/native/identity/login", "Native login, conditional on IDENTITY_NATIVE_LOGIN_GENERATION; not in frozen contract."],
  ["GET /api/v1/native/identity/me", "Native login, conditional on IDENTITY_NATIVE_LOGIN_GENERATION; not in frozen contract."],
  ["POST /api/v1/native/identity/logout", "Native login, conditional on IDENTITY_NATIVE_LOGIN_GENERATION; not in frozen contract."],
  // Candidate (V3.2 Batch 3, Z1): news village facet mirroring GET /api/v1/events/villages
  // over the same published-only public_items view. NOT in the frozen contract —
  // flagged for MAIN contract decision: add to contracts/openapi.json (50 paths,
  // 62 ops) via scripts/generate-openapi.ts, or remove the route.
  ["GET /api/v1/news/villages", "Candidate news village facet (Batch 3, Z1); mirrors events/villages; NOT in frozen contract — MAIN contract decision pending."],
]);

const normalize = (prefix, path) => {
  const joined = (prefix + "/" + path).replace(/\/+/g, "/");
  return joined.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
};

// All route registrations (method + raw path) found in `text`, with the index of
// each match so callers can check every literal is accounted for. Template paths
// such as "/api/v1/language/"+scope are expanded over the loop values in the file.
function routesIn(text) {
  const templates = [...text.matchAll(TEMPLATE_RE)];
  const templateRanges = templates.map((m) => [m.index, m.index + m[0].length]);
  const out = [];
  for (const m of templates) {
    const [, method, head, ident, tail] = m;
    const loop = new RegExp(`for\\s*\\(\\s*const\\s+${ident}\\s+of\\s+\\[([^\\]]+)\\]`).exec(text);
    assert.ok(loop, `cannot expand template loop variable ${ident} in: ${m[0]}`);
    const values = [...loop[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    assert.ok(values.length > 0, `empty template loop values for ${ident}`);
    for (const v of values) out.push({method, path: head + v + (tail ?? ""), index: m.index});
  }
  for (const m of text.matchAll(LITERAL_RE)) {
    if (templateRanges.some(([a, b]) => m.index >= a && m.index < b)) continue;
    out.push({method: m[1], path: m[2], index: m.index});
  }
  return out;
}

// Span of a top-level `export [async] function NAME(`: up to the next top-level
// `export ` declaration or end of file.
function fnSpan(text, name) {
  const start = text.search(new RegExp(`^export (?:async )?function ${name}\\b`, "m"));
  assert.ok(start >= 0, `exported function ${name} not found`);
  const rest = text.slice(start);
  const next = rest.slice(1).search(/^export /m);
  return [start, next < 0 ? text.length : start + 1 + next];
}

function collectRegistered() {
  const files = readdirSync(new URL(SRC, root)).filter((f) => f.endsWith(".ts"));
  const texts = new Map(files.map((f) => [f, read(SRC + f)]));
  const fnFile = new Map();
  for (const [f, text] of texts) {
    for (const m of text.matchAll(/^export (?:async )?function (\w+)/gm)) fnFile.set(m[1], f);
  }
  const mounts = new Map(); // fn name -> Set(prefix)
  const mount = (fn, prefix) => {
    if (!mounts.has(fn)) mounts.set(fn, new Set());
    mounts.get(fn).add(prefix);
  };
  const accounted = new Map(files.map((f) => [f, new Set()])); // file -> match indices

  // server.ts: register fns called on the root app get prefix ""; its own direct
  // routes are whole-file routes.
  const server = texts.get("server.ts");
  for (const m of server.matchAll(/register(\w+)\(\s*app\b/g)) mount("register" + m[1], "");
  assert.ok(/installIdentity\(\s*app\b/.test(server), "server.ts must call installIdentity(app, ...)");

  // identity.ts: app.register(async VAR => { ... }, {prefix: "P"}) blocks.
  const identity = texts.get("identity.ts");
  for (const m of identity.matchAll(/await app\.register\(async (\w+)=>\{/g)) {
    const after = identity.slice(m.index);
    const pm = /\},\{prefix:"([^"]+)"\}\)/.exec(after);
    assert.ok(pm, "register block without {prefix: ...} in identity.ts");
    const prefix = pm[1];
    const block = after.slice(0, pm.index);
    const blockStart = m.index;
    const callRe = new RegExp(`register(\\w+)\\(\\s*${m[1]}\\b`, "g");
    for (const r of block.matchAll(callRe)) mount("register" + r[1], prefix);
    for (const route of routesIn(block)) {
      // Direct routes inside the block (receiver is the block variable).
      accounted.get("identity.ts").add(blockStart + route.index);
    }
  }
  // The native-identity block is conditional on the generation flag.
  assert.ok(/IDENTITY_NATIVE_LOGIN_GENERATION===GENERATION/.test(identity),
    "native identity mount must stay gated on IDENTITY_NATIVE_LOGIN_GENERATION");

  const registered = new Set();
  const addRoutes = (fn, prefix) => {
    const file = fnFile.get(fn);
    assert.ok(file, `register function ${fn} has no defining file`);
    const [a, b] = fnSpan(texts.get(file), fn);
    for (const route of routesIn(texts.get(file).slice(a, b))) {
      registered.add(`${route.method.toUpperCase()} ${normalize(prefix, route.path)}`);
      accounted.get(file).add(a + route.index);
    }
    for (const d of DELEGATES[fn] ?? []) addRoutes(d, prefix);
  };
  for (const [fn, prefixes] of mounts) for (const p of prefixes) addRoutes(fn, p);
  // server.ts direct routes (whole file, prefix "").
  for (const route of routesIn(server)) {
    registered.add(`${route.method.toUpperCase()} ${normalize("", route.path)}`);
    accounted.get("server.ts").add(route.index);
  }
  // identity.ts direct routes inside the mount blocks (prefix per block).
  for (const m of identity.matchAll(/await app\.register\(async (\w+)=>\{/g)) {
    const after = identity.slice(m.index);
    const pm = /\},\{prefix:"([^"]+)"\}\)/.exec(after);
    const block = after.slice(0, pm.index);
    for (const route of routesIn(block)) {
      registered.add(`${route.method.toUpperCase()} ${normalize(pm[1], route.path)}`);
    }
  }

  // No other receiver may register a path: the only known non-route match is
  // the fetch Headers.get("request-id") call in mail-delivery.ts.
  for (const [f, text] of texts) {
    for (const m of text.matchAll(OTHER_RE)) {
      assert.ok(f === "mail-delivery.ts" && m[1] === "headers" && m[2] === "get" && m[3] === "request-id",
        `unexpected non-Fastify route-like call in ${f}: ${m[1]}.${m[2]}("${m[3]}")`);
    }
  }
  // Every route literal in every src file must be accounted for by a mount.
  for (const [f, text] of texts) {
    for (const route of routesIn(text)) {
      assert.ok(accounted.get(f).has(route.index),
        `unmounted route literal in ${f}: ${route.method.toUpperCase()} ${route.path}`);
    }
  }
  // Every exported register* function must be mounted somewhere.
  for (const [fn, file] of fnFile) {
    if (/^register/.test(fn)) assert.ok(mounts.has(fn), `register function ${fn} in ${file} is never mounted`);
  }
  return registered;
}

test("frozen OpenAPI contract (49 paths, v1.0.0, 61 ops) matches registered routes", () => {
  const doc = JSON.parse(read("contracts/openapi.json"));
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.info.version, "1.0.0");
  assert.equal(Object.keys(doc.paths).length, 49, "frozen contract must keep 49 paths");
  const contract = new Set();
  for (const [path, ops] of Object.entries(doc.paths)) {
    for (const method of Object.keys(ops)) {
      if (METHODS.includes(method)) contract.add(`${method.toUpperCase()} ${path}`);
    }
  }
  assert.equal(contract.size, 61, "frozen contract must keep 61 operations");
  assert.match(read("packages/platform-contract/status.ts"), /CONTRACT_VERSION\s*=\s*"1\.0\.0"/);
  assert.match(read("packages/platform-contract/home.ts"), /HOME_VERSION\s*=\s*"1\.0\.0"/);

  const registered = collectRegistered();
  const missing = [...contract].filter((op) => !registered.has(op)).sort();
  const extra = [...registered].filter((op) => !contract.has(op)).sort();
  const unlisted = extra.filter((op) => !EXTRA.has(op));
  const stale = [...EXTRA.keys()].filter((op) => !registered.has(op));
  console.log(`openapi-drift: contract=${contract.size} ops (${Object.keys(doc.paths).length} paths) ` +
    `matched=${contract.size - missing.length} missing=${missing.length} ` +
    `registered=${registered.size} extra=${extra.length} (allowlisted=${extra.length - unlisted.length})`);
  assert.deepEqual(missing, [], `contract operations with no route registration: ${missing.join(", ")}`);
  assert.deepEqual(unlisted, [], `registered routes outside the contract and not allowlisted: ${unlisted.join(", ")}`);
  assert.deepEqual(stale, [], `allowlist entries no longer registered (stale): ${stale.join(", ")}`);
});
