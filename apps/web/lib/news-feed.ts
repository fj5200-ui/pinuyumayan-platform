import { parsePublicQuery, type PublicItem } from "../../../packages/platform-contract/content.ts";
import { readContent } from "./content-upstream.ts";

type FeedFormat = "rss" | "atom";
const title = "卑南族文化綜合平台｜最新消息";
const description = "卑南族文化綜合平台的正式公告、部落資訊與文化報導。";
const supportedOrigins = new Set(["https://pinuyumayan.tw", "https://beta.pinuyumayan.tw"]);
const query = parsePublicQuery("news", { limit: "20" })!;
const header = '<?xml version="1.0" encoding="UTF-8"?>';
const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

function xml(value: string): string {
  return value
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd")
    .replace(/[&<>"']/g, char => entities[char]);
}

const entryId = (item: PublicItem) => `urn:uuid:${item.id}`;
const entryUrl = (origin: string, item: PublicItem) => `${origin}/news/${item.slug}`;

function rss(items: readonly PublicItem[], origin: string, self: string, updated: string | undefined): string {
  const entries = items.map(item => `
    <item>
      <title>${xml(item.payload.title)}</title>
      <link>${entryUrl(origin, item)}</link>
      <guid isPermaLink="false">${entryId(item)}</guid>
      <description>${xml(xml(item.payload.summary))}</description>
      <pubDate>${new Date(item.publishedAt).toUTCString()}</pubDate>
    </item>`).join("");
  const lastBuildDate = updated ? `<lastBuildDate>${new Date(updated).toUTCString()}</lastBuildDate>` : "";
  return `${header}
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${title}</title>
    <link>${origin}/news</link>
    <description>${description}</description>
    <language>zh-TW</language>
    <atom:link href="${self}" rel="self" type="application/rss+xml" />
    ${lastBuildDate}${entries}
  </channel>
</rss>`;
}

function atom(items: readonly PublicItem[], origin: string, self: string, updated: string): string {
  const entries = items.map(item => `
  <entry>
    <title type="text">${xml(item.payload.title)}</title>
    <id>${entryId(item)}</id>
    <link rel="alternate" href="${entryUrl(origin, item)}" />
    <published>${new Date(item.publishedAt).toISOString()}</published>
    <updated>${new Date(item.updatedAt).toISOString()}</updated>
    <summary type="text">${xml(item.payload.summary)}</summary>
  </entry>`).join("");
  return `${header}
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-TW">
  <title>${title}</title>
  <subtitle>${description}</subtitle>
  <id>${self}</id>
  <link rel="self" href="${self}" />
  <link rel="alternate" href="${origin}/news" />
  <author><name>卑南族文化綜合平台</name></author>
  <updated>${updated}</updated>${entries}
</feed>`;
}

export function newsFeedOrigin(): string | null {
  const origin = process.env.NEWS_FEED_ORIGIN?.replace(/\/$/, "");
  return origin && supportedOrigins.has(origin) ? origin : null;
}

export function newsFeedLinks(): {rss:string;atom:string}|null {
  const origin = newsFeedOrigin();
  return origin ? {rss:origin+"/news/rss.xml",atom:origin+"/news/atom.xml"} : null;
}

export async function newsFeedResponse(format: FeedFormat): Promise<Response> {
  const origin = newsFeedOrigin();
  const headers = new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (!origin) return new Response(null, { status: 503, headers });
  // Read the same live public projection as /news so a withdrawal is reflected on the next request.
  const data = await readContent(query);
  if (!data) return new Response(null, { status: 503, headers });
  const updated = data.items.map(item => new Date(item.updatedAt).toISOString()).sort().at(-1);
  const self = `${origin}/news/${format}.xml`;
  const body = format === "rss" ? rss(data.items, origin, self, updated)
    : atom(data.items, origin, self, updated ?? new Date().toISOString());
  headers.set("content-type", `application/${format}+xml; charset=utf-8`);
  return new Response(body, { headers });
}
