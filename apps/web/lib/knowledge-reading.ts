import type {DocumentPayload} from "../../../packages/platform-contract/content.ts";

export type ArticleSection = {index: number; id: string; title: string};

/** Titles determine anchors, so moving a section does not change its link. */
export function articleSections(blocks: DocumentPayload["blocks"], sectionIds?: readonly string[]): ArticleSection[] {
  const used = new Map<string, number>();
  return blocks.flatMap((block, index) => {
    if (block.type !== "heading") return [];
    if(sectionIds?.[index])return [{index,id:sectionIds[index],title:block.text}];
    const label = block.text.normalize("NFC").trim().toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 100);
    const base = "section-" + (label || "heading");
    let count = (used.get(base) ?? 0) + 1;
    let id = count === 1 ? base : base + "-" + count;
    while (used.has("id:" + id)) { count += 1; id = base + "-" + count; }
    used.set(base, count);
    used.set("id:" + id, 1);
    return [{index, id, title: block.text}];
  });
}
