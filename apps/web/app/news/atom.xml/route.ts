import { newsFeedResponse } from "../../../lib/news-feed.ts";

export const dynamic = "force-dynamic";

export function GET() {
  return newsFeedResponse("atom");
}
