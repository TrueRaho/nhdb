// What a title's whole printed title adds to the name shown above it.
// Client-safe: the details sheet, the swipe deck and the add list use it.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The full title with the display name inside it written as "…", so the
 * line under a heading carries only what the heading does not:
 * "(C106) [DogStyle (Menea the Dog)] … (Gakuen IDOLM@STER) [English]" under
 * "Hathuboshi Maple". Repeating the whole name there doubled long titles, and
 * a clamped line cut off its end — where the parody, the magazine issue and
 * the language are.
 *
 * Returns the full title unchanged when the name is not in it as written
 * (a site whose heading is in another script), and "" when it adds nothing.
 */
export function fullTitleExtras(fullTitle: string | undefined, name: string): string {
  const full = (fullTitle ?? "").replace(/\s+/g, " ").trim();
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!full || words.length === 0) return full;
  const inside = new RegExp(words.map(escape).join("\\s+"), "iu");
  if (!inside.test(full)) return full;
  const extras = full.replace(inside, "…").replace(/\s+/g, " ").trim();
  return /^[\s…]*$/u.test(extras) ? "" : extras;
}
