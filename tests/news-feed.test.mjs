import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { blankPayload } from "../packages/platform-contract/content.ts";
import { GENERATION } from "../packages/platform-contract/status.ts";

const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const [{ GET: rss }, { GET: atom }] = await Promise.all([
  import("../apps/web/app/news/rss.xml/route.ts"),
  import("../apps/web/app/news/atom.xml/route.ts"),
]).finally(() => hook.deregister());

const id = "0f8065e1-8cc4-4282-b93b-54ec3fe3f46c";
const item = {
  id, kind: "news", slug: "public-update", revision: 1,
  publishedAt: "2026-12-07T00:00:00Z", updatedAt: "2026-12-07T01:20:00.000Z",
  payload: {
    ...blankPayload("news"),
    title: "文化 & 族語",
    summary: "例句 <南王> 與 \"知本\"",
    publisher: "公開公告", sourceName: "公開來源", license: "測試授權",
    blocks: [{ type: "paragraph", text: "本文內容留在消息詳細頁。" }],
  },
  featuredActive: false, announcementActive: false, eventState: null, registrationState: null,
};
const snapshot = items => ({
  schemaVersion: "1.0.0", generation: GENERATION, kind: "news", total: items.length,
  page: 1, limit: 20, items,
});

function configure(t, origin) {
  const oldOrigin = process.env.NEWS_FEED_ORIGIN;
  const oldApi = process.env.STATUS_API_ORIGIN;
  if (origin === undefined) delete process.env.NEWS_FEED_ORIGIN;
  else process.env.NEWS_FEED_ORIGIN = origin;
  process.env.STATUS_API_ORIGIN = "https://public-api.example.test";
  t.after(() => {
    if (oldOrigin === undefined) delete process.env.NEWS_FEED_ORIGIN;
    else process.env.NEWS_FEED_ORIGIN = oldOrigin;
    if (oldApi === undefined) delete process.env.STATUS_API_ORIGIN;
    else process.env.STATUS_API_ORIGIN = oldApi;
  });
}

test("RSS and Atom serialize the same public news API and stable entry links", async t => {
  configure(t, "https://beta.pinuyumayan.tw/");
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.href, "https://public-api.example.test/api/v1/content/news?q=&category=all&page=1&limit=20&sort=latest&state=all");
    assert.equal(init.cache, "no-store");
    assert.equal(init.headers.authorization, undefined);
    return Response.json(snapshot([item]));
  });
  for (const [format, get] of [["rss", rss], ["atom", atom]]) {
    const response = await get();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), `application/${format}+xml; charset=utf-8`);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.text();
    assert.ok(body.includes(`https://beta.pinuyumayan.tw/news/${format}.xml`));
    assert.ok(body.includes("https://beta.pinuyumayan.tw/news/public-update"));
    assert.ok(body.includes(`urn:uuid:${id}`));
    assert.ok(body.includes("文化 &amp; 族語"));
    assert.ok(body.includes(format === "rss" ? "&amp;lt;南王&amp;gt;" : "&lt;南王&gt;"));
    assert.ok(body.includes(format === "rss" ? "Mon, 07 Dec 2026 00:00:00 GMT" : "2026-12-07T01:20:00.000Z"));
    assert.ok(!body.includes(item.payload.blocks[0].text));
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test("a removed public item is absent from the next Atom response", async t => {
  configure(t, "https://pinuyumayan.tw");
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(snapshot([item])));
  assert.ok((await (await atom()).text()).includes(id));
  fetch.mock.mockImplementation(async () => Response.json(snapshot([])));
  const result = await atom();
  assert.equal(result.status, 200);
  const empty = await result.text();
  assert.ok(!empty.includes(id) && !empty.includes("<entry>"));
  assert.match(empty, /<updated>\d{4}-\d{2}-\d{2}T[^<]+Z<\/updated>/);
});

test("feeds require an explicit known origin and surface upstream unavailability", async t => {
  configure(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(snapshot([{ ...item, state: "draft" }])));
  for (const origin of [undefined, "https://example.test", "https://pinuyumayan.tw/news", "http://pinuyumayan.tw"]) {
    if (origin === undefined) delete process.env.NEWS_FEED_ORIGIN;
    else process.env.NEWS_FEED_ORIGIN = origin;
    assert.equal((await rss()).status, 503);
  }
  assert.equal(fetch.mock.callCount(), 0);
  process.env.NEWS_FEED_ORIGIN = "https://pinuyumayan.tw";
  const wrongShape = await rss();
  assert.equal(wrongShape.status, 503);
  assert.equal(await wrongShape.text(), "");
  fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal((await atom()).status, 503);
});

test("visible subscription destinations share the allowlisted feed origin", async t => {
  configure(t);
  const {newsFeedLinks} = await import("../apps/web/lib/news-feed.ts");
  assert.equal(newsFeedLinks(), null);
  process.env.NEWS_FEED_ORIGIN = "https://example.test";
  assert.equal(newsFeedLinks(), null);
  process.env.NEWS_FEED_ORIGIN = "https://pinuyumayan.tw/";
  assert.deepEqual(newsFeedLinks(), {rss:"https://pinuyumayan.tw/news/rss.xml", atom:"https://pinuyumayan.tw/news/atom.xml"});
  process.env.NEWS_FEED_ORIGIN = "https://beta.pinuyumayan.tw";
  assert.deepEqual(newsFeedLinks(), {rss:"https://beta.pinuyumayan.tw/news/rss.xml", atom:"https://beta.pinuyumayan.tw/news/atom.xml"});
});
