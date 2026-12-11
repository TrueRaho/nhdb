import type { Item } from "./data";

const LISTS = [
  ["tags", "tag", "tags"],
  ["artists", "artist", "artists"],
  ["groups", "group", "groups"],
  ["parodies", "parody", "parodies"],
  ["characters", "character", "characters"],
] as const;

/**
 * What a re-scrape changed, in words — "2 tags added · 40 → 42 pages · new
 * cover" — or "" when it changed nothing a reader sees. The refresh button
 * used to stop spinning and say nothing, so "updated" and "the site had
 * nothing new" (and "it failed") looked the same.
 */
export function describeRefresh(before: Item, after: Item): string {
  const parts: string[] = [];
  if (after.titleName !== before.titleName) parts.push("new title");
  else if ((after.fullTitle ?? "") !== (before.fullTitle ?? "") && after.fullTitle) {
    parts.push(before.fullTitle ? "new full title" : "full title found");
  }
  for (const [key, one, many] of LISTS) {
    const was = new Set(before[key]);
    const now = new Set(after[key]);
    const added = after[key].filter((x) => !was.has(x)).length;
    const removed = before[key].filter((x) => !now.has(x)).length;
    if (added) parts.push(`${added} ${added === 1 ? one : many} added`);
    if (removed) parts.push(`${removed} ${removed === 1 ? one : many} removed`);
  }
  if (after.pages !== before.pages) parts.push(`${before.pages} → ${after.pages} pages`);
  if (after.imageLink !== before.imageLink) parts.push("new cover");
  // Days ago, so only "it had none and now has one" means anything here.
  if (before.uploadedAt == null && after.uploadedAt != null) parts.push("upload date found");
  return parts.join(" · ");
}
