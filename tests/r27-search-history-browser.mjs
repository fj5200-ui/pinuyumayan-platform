import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Run from the built platform worktree or set R27_WEB_ROOT to its path.
const worktree = resolve(process.env.R27_WEB_ROOT ?? ".");
const browserExecutable = process.env.R27_CHROME_BIN ?? "/usr/bin/chromium";
const reportPath = process.env.R27_BROWSER_OUTPUT;
const checkIdentity = process.env.R27_CHECK_AUTH === "1";
const enabledLabel = "保留本分頁的搜尋紀錄";
const firstTerm = "搜尋測試甲";
const secondTerm = "搜尋測試乙";
const blockedTerm = "寫入失敗測試";
const suggestionTerm = "輸入法提示";
const longTerm = "測".repeat(80);
const removePrefix = "從最近搜尋移除 ";
const storageKey = "pinu-recent-searches-v1";
const identityRevisionKey = "pinu-recent-searches-identity-revision";
const kinds = ["culture", "places", "language", "events", "news", "knowledge"];
const suggestion = {
  kind: "news",
  id: "216a067d-6857-4a44-b482-234c99173d70",
  routeKey: "r27-fixture-suggestion",
  title: "隔離提示測試結果",
  excerpt: "測試用資料",
  category: "fixture",
  dialect: null,
  publishedAt: "2026-12-07T12:00:00Z",
  score: 100,
};

const checks = [];
const errors = [];
const publicRequests = [];
const identityFixture = {
  key: randomBytes(32).toString("hex"),
  token: randomBytes(32).toString("base64url"),
  identifier: "isolated-search-fixture@example.invalid",
  password: randomBytes(24).toString("hex"),
  rejected: 0,
  signedIn: 0,
  signedOut: 0,
  active: false,
};
const syntheticIdentity = {
  id: "e1ae1326-2746-4a7e-b7bb-7e071440180e",
  displayName: "隔離搜尋驗證帳號",
  level: "password",
  grants: [{ role: "member", scope: "self" }],
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  validationOnly: true,
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function check(name, passed) {
  checks.push({ name, passed: Boolean(passed) });
  console.log(`${passed ? "PASS" : "FAIL"} ${name}`);
  assert.ok(passed, name);
}

async function until(predicate, name, timeoutMs = 12_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch (error) {
      if (!/execution context (?:was destroyed|with specified id)|default execution context/i.test(error.message)) throw error;
    }
    await wait(75);
  }
  throw Error(`Timed out: ${name}`);
}

async function replyIdentity(request, response, path) {
  function reply(status, data) {
    response.statusCode = status;
    response.end(JSON.stringify(data));
  }

  if (request.headers["x-pinu-bff-key"] !== identityFixture.key) return reply(403, {});
  if (path === "/api/v1/identity/login" && request.method === "POST") {
    let payload = "";
    for await (const chunk of request) {
      payload += chunk.toString();
      if (payload.length > 512) return reply(400, {});
    }
    let body;
    try { body = JSON.parse(payload); } catch { return reply(400, {}); }
    if (body.identifier !== identityFixture.identifier || body.password !== identityFixture.password) {
      identityFixture.rejected++;
      return reply(401, {});
    }
    identityFixture.active = true;
    identityFixture.signedIn++;
    return reply(200, { identity: syntheticIdentity, token: identityFixture.token });
  }
  if (!identityFixture.active || request.headers.authorization !== `Bearer ${identityFixture.token}`) return reply(401, {});
  if (path === "/api/v1/identity/me" && request.method === "GET") return reply(200, syntheticIdentity);
  if (path === "/api/v1/identity/logout" && request.method === "POST") {
    identityFixture.active = false;
    identityFixture.signedOut++;
    return reply(200, { ok: true });
  }
  return reply(503, {});
}

const fixture = createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  if (checkIdentity && url.pathname.startsWith("/api/v1/identity/")) {
    void replyIdentity(request, response, url.pathname).catch(() => {
      response.statusCode = 500;
      response.end("{}");
    });
    return;
  }
  if (url.pathname !== "/api/v1/search/public") {
    response.statusCode = 503;
    response.end("{}");
    return;
  }

  const query = url.searchParams;
  const page = Number(query.get("page") ?? "1");
  const limit = Number(query.get("limit") ?? "20");
  publicRequests.push({ q: query.get("q"), page, limit });
  const items = query.get("q") === suggestionTerm ? [suggestion] : [];
  response.end(JSON.stringify({
    schemaVersion: "1.1.0",
    generation: "rebuild-20261206-1820",
    scope: "public",
    total: items.length,
    page,
    limit,
    facets: kinds.map((kind) => ({ kind, count: kind === suggestion.kind ? items.length : 0 })),
    items,
  }));
});

async function bind(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function releasePort() {
  const temporary = createServer();
  const port = await bind(temporary);
  await new Promise((done) => temporary.close(done));
  return port;
}

let web;
let chrome;
let scenario;
let websocket;
let sequence = 0;
let origin;
let failure = null;
const pending = new Map();
const targets = new Map();

function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error(`Chromium command timed out: ${method}`));
    }, 10_000);
    pending.set(id, { resolve, reject, timer });
    websocket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function openPage() {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  targets.set(sessionId, targetId);
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  return sessionId;
}

async function evaluate(sessionId, expression) {
  const result = await send("Runtime.evaluate", {
    expression, userGesture: true, awaitPromise: true, returnByValue: true,
  }, sessionId);
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

async function navigate(sessionId, path = "/search") {
  await send("Page.navigate", { url: origin + path }, sessionId);
  await until(() => evaluate(sessionId, `location.href === ${JSON.stringify(origin + path)} && document.readyState === 'complete' && !!document.querySelector('.search-trigger')`), "search page ready");
}

async function key(sessionId, value, code, modifiers = 0) {
  const descriptors = { key: value, code: value.length === 1 ? `Key${value.toUpperCase()}` : value, windowsVirtualKeyCode: code, modifiers };
  const down = value === "Enter" ? { type: "keyDown", text: "\r", unmodifiedText: "\r" } : { type: "rawKeyDown" };
  await send("Input.dispatchKeyEvent", { ...down, ...descriptors }, sessionId);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...descriptors }, sessionId);
}

async function enterText(sessionId, selector, text) {
  assert.ok(await evaluate(sessionId, `(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) return false; input.focus(); input.select(); return true; })()`));
  await send("Input.insertText", { text }, sessionId);
}

const dialogInput = "dialog[open] input[type=search]";
const dialogOpen = "!!document.querySelector('dialog.search-dialog[open]')";
const consentInput = `[...document.querySelectorAll('dialog[open] label')].find(label => label.textContent.includes(${JSON.stringify(enabledLabel)}))?.querySelector('input[type=checkbox]')`;

async function openSearch(sessionId, expectEmpty = true) {
  await until(async () => {
    if (await evaluate(sessionId, dialogOpen)) return true;
    await evaluate(sessionId, "document.querySelector('.search-trigger')?.click(); true");
    return false;
  }, "search dialog open");
  if (expectEmpty) await until(() => evaluate(sessionId, `!!(${consentInput}) && document.querySelector(${JSON.stringify(dialogInput)}).value === ''`), "empty launcher and history control");
}

async function closeSearch(sessionId) {
  await key(sessionId, "Escape", 27);
  await until(async () => !(await evaluate(sessionId, dialogOpen)), "Escape closed search dialog");
}

async function setConsent(sessionId, enabled) {
  await evaluate(sessionId, `(() => { const input = ${consentInput}; if (input.checked !== ${enabled}) input.click(); return true; })()`);
  await until(() => evaluate(sessionId, `(${consentInput}).checked === ${enabled}`), "history consent updated");
}

function historyTerms(sessionId) {
  return evaluate(sessionId, `Array.from(document.querySelectorAll('dialog[open] button[aria-label]'), button => button.getAttribute('aria-label')).filter(label => label.startsWith(${JSON.stringify(removePrefix)})).map(label => label.slice(${removePrefix.length}))`);
}

async function assertHistory(sessionId, expected) {
  await until(async () => JSON.stringify(await historyTerms(sessionId)) === JSON.stringify(expected), `recent terms ${expected.join(", ")}`);
}

async function submit(sessionId, selector, query) {
  await enterText(sessionId, selector, query);
  await key(sessionId, "Enter", 13);
  await until(() => evaluate(sessionId, `location.pathname === '/search' && new URLSearchParams(location.search).get('q') === ${JSON.stringify(query)} && document.querySelector('#search-keyword-input')?.value === ${JSON.stringify(query)} && !document.querySelector('dialog.search-dialog[open]')`), `search query submitted ${query}`);
}

async function clickButton(sessionId, matcher) {
  assert.ok(await evaluate(sessionId, `(() => { const button = [...document.querySelectorAll('dialog[open] button')].find(button => ${matcher}); if (!button || button.disabled || !button.getClientRects().length) return false; button.click(); return true; })()`), "visible search history button");
}

async function clickControl(sessionId, selector, label) {
  assert.ok(await evaluate(sessionId, `(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(button => button.textContent.trim() === ${JSON.stringify(label)});
    if (!button || button.disabled || !button.getClientRects().length) return false;
    button.click();
    return true;
  })()`), `visible control ${label}`);
}

async function activate(sessionId) {
  await send("Target.activateTarget", { targetId: targets.get(sessionId) });
}

function marker(sessionId) {
  return evaluate(sessionId, `localStorage.getItem(${JSON.stringify(identityRevisionKey)})`);
}

async function assertIdentityReset(sessionId) {
  await assertHistory(sessionId, []);
  await until(() => evaluate(sessionId, `(${consentInput}).checked === false && sessionStorage.getItem(${JSON.stringify(storageKey)}) === null`), "peer tab disabled and removed its stored history");
}

async function exerciseIdentityHistory(primary, peer) {
  const beforeLoginTerm = "登入前分頁紀錄";
  const beforeLogoutTerm = "登出前分頁紀錄";
  await activate(primary);
  await submit(primary, dialogInput, beforeLoginTerm);
  await openSearch(primary);
  await assertHistory(primary, [beforeLoginTerm]);
  const beforeLoginRevision = await marker(primary);

  await activate(peer);
  await navigate(peer, "/login?next=%2Fmember");
  await enterText(peer, ".auth-form input[name=identifier]", identityFixture.identifier);
  await enterText(peer, ".auth-form input[name=password]", "Wrong disposable fixture password");
  await clickControl(peer, ".auth-form button[type=submit]", "登入");
  await until(() => identityFixture.rejected === 1, "fixture refused the invalid credential");
  await until(() => evaluate(peer, "document.querySelector('.auth-message')?.textContent.includes('不正確')"), "login form shows rejection");
  check("rejected login keeps the populated peer tab history and revision", (await historyTerms(primary)).join("") === beforeLoginTerm && (await marker(primary)) === beforeLoginRevision);

  await enterText(peer, ".auth-form input[name=password]", identityFixture.password);
  await clickControl(peer, ".auth-form button[type=submit]", "登入");
  await until(() => identityFixture.signedIn === 1, "fixture accepted the login form");
  await until(() => evaluate(peer, "location.pathname === '/member' && [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '登出')"), "authenticated member page");
  await assertIdentityReset(primary);
  const loginRevision = await marker(primary);
  check("successful login removes old history in a different open tab", loginRevision !== beforeLoginRevision && /^\d+\.\d+\.\d+\.\d+$/.test(loginRevision));

  await activate(primary);
  await setConsent(primary, true);
  await submit(primary, dialogInput, beforeLogoutTerm);
  await openSearch(primary);
  await assertHistory(primary, [beforeLogoutTerm]);
  await activate(peer);
  await clickControl(peer, "main button", "登出");
  await until(() => identityFixture.signedOut === 1, "fixture ended the authenticated session");
  await until(() => evaluate(peer, "location.pathname === '/login' && !!document.querySelector('.auth-form')"), "logout returned to login form");
  await assertIdentityReset(primary);
  const logoutRevision = await marker(primary);
  check("successful logout removes old history in a different open tab", logoutRevision !== loginRevision && /^\d+\.\d+\.\d+\.\d+$/.test(logoutRevision));
}

try {
  const fixturePort = await bind(fixture);
  const webPort = await releasePort();
  origin = `http://127.0.0.1:${webPort}`;
  scenario = await mkdtemp(join(tmpdir(), "pinu-r27-search-"));
  const profile = join(scenario, "browser");
  const keyFile = join(scenario, "identity-fixture-key");
  if (checkIdentity) await writeFile(keyFile, identityFixture.key, { mode: 0o600 });
  web = spawn(process.execPath, [join(worktree, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(webPort)], {
    cwd: join(worktree, "apps/web"),
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      STATUS_API_ORIGIN: `http://127.0.0.1:${fixturePort}`,
      ...(checkIdentity ? { IDENTITY_BFF_KEY_FILE: keyFile, IDENTITY_ALLOWED_ORIGINS: origin } : {}),
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await until(async () => {
    if (web.exitCode !== null) throw Error("Built Web candidate did not start");
    try { return (await fetch(`${origin}/search`)).ok; } catch { return false; }
  }, "built loopback Web candidate");

  chrome = spawn(browserExecutable, [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking",
    "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });
  let debuggerEndpoint;
  await until(async () => {
    if (chrome.exitCode !== null) throw Error("Chromium did not start");
    try {
      const [port, socketPath] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).trim().split("\n");
      debuggerEndpoint = `ws://127.0.0.1:${port}${socketPath}`;
      return Boolean(socketPath);
    } catch { return false; }
  }, "Chromium debugger endpoint");
  websocket = new WebSocket(debuggerEndpoint);
  await once(websocket, "open");
  websocket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const task = pending.get(message.id);
    if (task) {
      pending.delete(message.id);
      clearTimeout(task.timer);
      if (message.error) task.reject(Error(message.error.message));
      else task.resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
  };

  const page = await openPage();
  await navigate(page);
  await openSearch(page);
  check("history is disabled and empty on first open", await evaluate(page, `(${consentInput}).checked === false && sessionStorage.getItem(${JSON.stringify(storageKey)}) === null`) && !(await historyTerms(page)).length);
  await closeSearch(page);
  await until(() => evaluate(page, "document.activeElement.matches('.search-trigger')"), "focus restored after asynchronous close event");
  check("Escape restores keyboard focus to the launcher", await evaluate(page, "document.activeElement.matches('.search-trigger')"));
  await key(page, "k", 75, 2);
  await until(() => evaluate(page, dialogOpen), "Ctrl+K reopened the launcher");
  check("Ctrl+K reopens the launcher and focuses its input", await evaluate(page, `document.activeElement.matches(${JSON.stringify(dialogInput)})`));
  await submit(page, dialogInput, "預設停用測試");
  await openSearch(page);
  check("submitting while disabled saves nothing", !(await historyTerms(page)).length);
  await setConsent(page, true);

  const draft = "尚未完成的組字";
  await evaluate(page, `document.querySelector(${JSON.stringify(dialogInput)}).focus(); true`);
  await send("Input.imeSetComposition", { text: draft, selectionStart: draft.length, selectionEnd: draft.length }, page);
  await until(() => evaluate(page, `document.querySelector(${JSON.stringify(dialogInput)}).value === ${JSON.stringify(draft)}`), "composition reached the input");
  await wait(450);
  check("uncommitted IME emits no search request", !publicRequests.some(({ q }) => q === draft));
  await send("Input.insertText", { text: suggestionTerm }, page);
  await until(() => evaluate(page, "document.querySelector('[role=option]')?.textContent.includes('隔離提示測試結果')"), "transient search suggestions");
  await key(page, "ArrowDown", 40);
  check("ArrowDown selects the actual visible suggestion", await evaluate(page, `document.querySelector(${JSON.stringify(dialogInput)}).getAttribute('aria-activedescendant') === document.querySelector('[role=option][aria-selected=true]')?.id`));
  await closeSearch(page);
  await openSearch(page, false);
  check("canceled search keeps its editable draft", await evaluate(page, `document.querySelector(${JSON.stringify(dialogInput)}).value === ${JSON.stringify(suggestionTerm)}`));
  await evaluate(page, `document.querySelector(${JSON.stringify(dialogInput)}).select(); true`);
  await key(page, "Backspace", 8);
  await until(() => evaluate(page, `!!(${consentInput}) && document.querySelector(${JSON.stringify(dialogInput)}).value === ''`), "history visible after clearing the unsubmitted draft");
  await assertHistory(page, []);
  check("typing and viewing a suggestion saves nothing while enabled", !(await historyTerms(page)).length);

  const invalid = '"未閉合的引號';
  await enterText(page, dialogInput, invalid);
  await key(page, "Enter", 13);
  await until(() => evaluate(page, "document.querySelector('dialog[open] .search-overlay-state')?.textContent.includes('引號')"), "invalid query feedback");
  check("invalid query retains the dialog and does not reach the search API", !publicRequests.some(({ q }) => q === invalid));

  await submit(page, dialogInput, firstTerm);
  await openSearch(page);
  await assertHistory(page, [firstTerm]);
  check("launcher submit adds one term on reopening the empty launcher", await evaluate(page, "document.querySelector('dialog[open]').innerText.includes('最近搜尋')"));
  await closeSearch(page);
  await submit(page, "#search-keyword-input", secondTerm);
  await openSearch(page);
  await assertHistory(page, [secondTerm, firstTerm]);
  check("results form submission shares the same ordered history", true);

  await clickButton(page, `button.textContent.trim() === ${JSON.stringify(firstTerm)}`);
  await until(() => evaluate(page, `new URLSearchParams(location.search).get('q') === ${JSON.stringify(firstTerm)} && !document.querySelector('dialog.search-dialog[open]')`), "recent term replayed");
  await openSearch(page);
  await assertHistory(page, [firstTerm, secondTerm]);
  check("replay reruns a term and moves it to the front without duplication", true);

  await submit(page, dialogInput, longTerm);
  await openSearch(page);
  await assertHistory(page, [longTerm, firstTerm, secondTerm]);
  for (const width of [320, 390]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }, page);
    await until(() => evaluate(page, `innerWidth === ${width}`), `${width}px viewport activated`);
    check(`${width}px viewport keeps an 80-character term and its remove control in bounds`, await evaluate(page, `(() => {
      const dialog = document.querySelector('dialog.search-dialog[open]');
      const bounds = dialog.getBoundingClientRect();
      return dialog.scrollWidth <= dialog.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1 && [...dialog.querySelectorAll('.search-history button')].every(button => { const rect = button.getBoundingClientRect(); return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1; });
    })()`));
  }
  await send("Emulation.clearDeviceMetricsOverride", {}, page);
  await clickButton(page, `button.getAttribute('aria-label') === ${JSON.stringify(removePrefix + longTerm)}`);
  await assertHistory(page, [firstTerm, secondTerm]);
  await closeSearch(page);

  await evaluate(page, "globalThis.restoreSearchStorage = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (this === sessionStorage) throw new DOMException('Fixture quota limit', 'QuotaExceededError'); return globalThis.restoreSearchStorage.call(this, key, value); }; true");
  await openSearch(page);
  await submit(page, dialogInput, blockedTerm);
  await openSearch(page);
  await assertHistory(page, [firstTerm, secondTerm]);
  check("failed storage write allows search and keeps existing history", true);
  await evaluate(page, "Storage.prototype.setItem = globalThis.restoreSearchStorage; true");
  await closeSearch(page);

  await send("Page.reload", {}, page);
  await until(() => evaluate(page, "document.readyState === 'complete' && !!document.querySelector('.search-trigger')"), "same-tab reload");
  await openSearch(page);
  await assertHistory(page, [firstTerm, secondTerm]);
  check("same-tab reload preserves terms and opt-in", await evaluate(page, `(${consentInput}).checked === true`));
  const freshTab = await openPage();
  await navigate(freshTab);
  await openSearch(freshTab);
  check("fresh independent tab has no opener and inherits no consent or terms", await evaluate(freshTab, `window.opener === null && (${consentInput}).checked === false`) && !(await historyTerms(freshTab)).length);

  await activate(page);
  await clickButton(page, `button.getAttribute('aria-label') === ${JSON.stringify(removePrefix + firstTerm)}`);
  await assertHistory(page, [secondTerm]);
  check("individual removal preserves the other history item and returns focus", await evaluate(page, `document.activeElement.matches(${JSON.stringify(dialogInput)})`));
  await clickButton(page, "button.textContent.trim() === '清除最近搜尋'");
  await assertHistory(page, []);
  check("clear removes all terms, keeps opt-in, and returns focus", await evaluate(page, `(${consentInput}).checked === true && document.activeElement.matches(${JSON.stringify(dialogInput)})`));
  await submit(page, dialogInput, "停用前保存");
  await openSearch(page);
  await assertHistory(page, ["停用前保存"]);
  await setConsent(page, false);
  await assertHistory(page, []);
  check("disabling erases its browser storage entry", await evaluate(page, `sessionStorage.getItem(${JSON.stringify(storageKey)}) === null`));
  await setConsent(page, true);
  check("disabling purges stored terms and re-enabling cannot restore them", !(await historyTerms(page)).length);
  if (checkIdentity) await exerciseIdentityHistory(page, freshTab);
  check("ordinary results submissions reached the API fixture", [firstTerm, secondTerm, blockedTerm].every(term => publicRequests.some(({ q, limit }) => q === term && limit === 20)));
  check("Chromium reported no uncaught runtime exceptions", errors.length === 0);
} catch (error) {
  failure = error.message;
  console.error(error);
  process.exitCode = 1;
} finally {
  if (websocket?.readyState === WebSocket.OPEN) websocket.close();
  for (const task of pending.values()) clearTimeout(task.timer);
  for (const child of [chrome, web]) {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await Promise.race([once(child, "exit"), wait(1200)]).catch(() => {});
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }
  fixture.closeAllConnections();
  if (fixture.listening) await new Promise((done) => fixture.close(done));
  if (scenario) await rm(scenario, { recursive: true, force: true, maxRetries: 3 });
  const report = { scope: `loopback production build, Chromium, isolated public search${checkIdentity ? " and identity" : ""} fixtures`, checks, errors, failure, requests: publicRequests.length };
  if (reportPath) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const passed = checks.filter(check => check.passed).length;
  console.log(failure ? `${passed} verified checks before the regression stopped` : `${passed}/${checks.length} verified checks`);
}
