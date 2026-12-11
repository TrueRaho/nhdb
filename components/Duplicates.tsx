"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmSeriesAction, markDistinctAction, mergeDuplicatesAction, rejectSeriesAction } from "@/app/actions";
import { itemLabel, itemUrl, type Item } from "@/lib/data";
import { fullTitleExtras } from "@/lib/full-title";
import { siteName } from "@/lib/sources";
import { daysAgoLabel, readTimes } from "@/lib/utils";
import { NhCover } from "./Primitives";

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";

const groupKey = (g: readonly Item[]) => g.map((i) => i.hashtag).join("-");

/** What the page says about a group besides "same name": reasons to look before keeping one. */
export function groupNotes(group: readonly Item[]): string[] {
  const notes: string[] = [];
  const pages = group.map((i) => i.pages).filter((p) => p > 0);
  if (pages.length > 1 && Math.min(...pages) < 0.75 * Math.max(...pages)) {
    notes.push("The page counts differ a lot: one may be a single chapter or a preview of the other.");
  }
  const names = new Set(group.map((i) => i.alterName?.trim().toLowerCase()).filter(Boolean));
  if (names.size > 1) notes.push("You gave them different custom names.");
  if (group.some((i) => !i.fullTitle)) {
    notes.push(
      "Some have no full title on record. Parts such as “(1)” and “(2)” are printed there — " +
      "refresh those titles in their details to read it.",
    );
  }
  return notes;
}

/**
 * /duplicates: groups of titles that look like one work saved twice. Keeping
 * one folds the others into it (reads, custom name, added date) and deletes
 * them; "not the same work" keeps them all and stops listing the group.
 * Below them, titles that might be parts of one series (lib/series.ts): the
 * names alone did not prove it, so the user says.
 */
export function Duplicates({ initialGroups, initialSuggestions = [] }: {
  initialGroups: Item[][];
  /** Possible series, each in reading order. */
  initialSuggestions?: Item[][];
}) {
  const [groups, setGroups] = useState(initialGroups);
  const [suggestions, setSuggestions] = useState(initialSuggestions);
  const [pending, setPending] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ group: string; keep: number } | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function settle(
    key: string, run: () => Promise<{ error: string } | object>, done: string,
    list: "groups" | "suggestions" = "groups",
  ) {
    if (pending) return;
    setPending(key);
    setError("");
    setStatus("");
    try {
      const result = await run();
      if ("error" in result) {
        setError((result as { error: string }).error);
        return;
      }
      (list === "groups" ? setGroups : setSuggestions)((prev) => prev.filter((g) => groupKey(g) !== key));
      setConfirm(null);
      setStatus(done);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(null);
    }
  }

  const keep = (group: Item[], item: Item) => {
    const others = group.filter((i) => i.hashtag !== item.hashtag);
    void settle(
      groupKey(group),
      () => mergeDuplicatesAction(item.hashtag, others.map((i) => i.hashtag)),
      `Kept ${itemLabel(item)}; deleted ${others.map(itemLabel).join(", ")}.`,
    );
  };

  const distinct = (group: Item[]) =>
    void settle(
      groupKey(group),
      () => markDistinctAction(group.map((i) => i.hashtag)),
      `${group.map(itemLabel).join(" and ")} stay as different works.`,
    );

  const answer = (group: Item[], oneSeries: boolean) => {
    const ids = group.map((i) => i.hashtag);
    void settle(
      groupKey(group),
      () => (oneSeries ? confirmSeriesAction(ids) : rejectSeriesAction(ids)),
      oneSeries
        ? `${group.map(itemLabel).join(", ")} are one series: the gallery shows them as one card.`
        : `${group.map(itemLabel).join(", ")} are not suggested as one series again.`,
      "suggestions",
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="font-display text-2xl font-bold tracking-[-0.02em]">Saved twice?</h2>
        <p className="text-sm text-nh-text-2">
          Titles by the same artist or group whose names say they are one work — most often an original and,
          added later, its translation. Keep one: it takes over the others’ reads, custom name and added date,
          and the others are deleted. Or mark them as different works, and they are not listed again.
        </p>
      </div>

      <p role="status" className="text-sm text-nh-text-2 empty:hidden">{status}</p>
      <p role="alert" className="text-sm text-[#ff6b6b] empty:hidden">{error}</p>

      {groups.length === 0 ? (
        <p className="rounded-xl border border-nh-border bg-nh-surface p-5 text-sm text-nh-text-2">
          No duplicates found.
        </p>
      ) : (
        groups.map((group) => {
          const key = groupKey(group);
          const notes = groupNotes(group);
          const busy = pending === key;
          return (
            <section
              key={key}
              aria-label={`Possibly one work: ${group.map(itemLabel).join(", ")}`}
              className="flex flex-col gap-3 rounded-2xl border border-nh-border bg-nh-surface p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-mono text-[11px] uppercase tracking-wider text-nh-text-3">
                  same work? · {group.length} titles
                </h3>
                <span className="flex-1" />
                <Button variant="outline" size="sm" disabled={busy} onClick={() => distinct(group)}>
                  different works
                </Button>
              </div>
              {notes.length > 0 && (
                <ul className="flex flex-col gap-1 text-xs text-[#e0a23a]">
                  {notes.map((n) => <li key={n}>{n}</li>)}
                </ul>
              )}
              <ul className="flex flex-col gap-2">
                {group.map((item) => {
                  const extras = item.alterName ? item.fullTitle || "" : fullTitleExtras(item.fullTitle, item.titleName);
                  const asking = confirm?.group === key && confirm.keep === item.hashtag;
                  const others = group.length - 1;
                  return (
                    <li key={item.hashtag} className="flex gap-3 rounded-lg border border-nh-border bg-nh-surface-2 p-2">
                      <div className="w-16 shrink-0">
                        <NhCover item={item} size="sm" label={false} />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex items-center gap-2 font-mono text-[10px] tracking-wider text-nh-text-3">
                          <span className="text-nh-accent">{itemLabel(item)}</span>
                          <span>{siteName(item.source)}</span>
                          <a
                            href={itemUrl(item)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`inline-flex items-center gap-0.5 rounded-sm hover:text-nh-text-1 ${FOCUS_RING}`}
                          >
                            open <ArrowUpRight className="size-3" aria-hidden />
                          </a>
                        </div>
                        <div className="font-display text-sm font-bold text-nh-text-1">
                          {item.alterName || item.titleName}
                        </div>
                        {extras && <div className="break-words font-mono text-[10px] leading-snug text-nh-text-3">{extras}</div>}
                        <div className="font-mono text-[10px] text-nh-text-3">
                          {item.pages}p · {readTimes(item.readCount)} · added {daysAgoLabel(item.addedAt)}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          {asking ? (
                            <>
                              <span className="text-xs text-nh-text-2">
                                Delete the other {others === 1 ? "title" : `${others} titles`} and keep this one?
                              </span>
                              <Button size="sm" disabled={busy} onClick={() => keep(group, item)}>
                                {busy ? "keeping…" : "keep this one"}
                              </Button>
                              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(null)}>
                                cancel
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => setConfirm({ group: key, keep: item.hashtag })}
                            >
                              keep this one…
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}

      <div className="mt-4 flex flex-col gap-2">
        <h2 className="font-display text-2xl font-bold tracking-[-0.02em]">One series?</h2>
        <p className="text-sm text-nh-text-2">
          Titles by the same artist or group with alike names — one name holds the other, or a word or two
          differ. Parts whose names differ only by a number or a part word are grouped on their own; these
          need your answer. One series: the gallery shows them as one card, opened at the first part you have
          not read.
        </p>
      </div>
      {suggestions.length === 0 ? (
        <p className="rounded-xl border border-nh-border bg-nh-surface p-5 text-sm text-nh-text-2">
          Nothing to ask about.
        </p>
      ) : (
        suggestions.map((group) => {
          const key = groupKey(group);
          const busy = pending === key;
          return (
            <section
              key={key}
              aria-label={`Possibly one series: ${group.map(itemLabel).join(", ")}`}
              className="flex flex-col gap-3 rounded-2xl border border-nh-border bg-nh-surface p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-mono text-[11px] uppercase tracking-wider text-nh-text-3">
                  one series? · {group.length} titles
                </h3>
                <span className="flex-1" />
                <Button variant="outline" size="sm" disabled={busy} onClick={() => answer(group, false)}>
                  not a series
                </Button>
                <Button size="sm" disabled={busy} onClick={() => answer(group, true)}>
                  {busy ? "saving…" : "one series"}
                </Button>
              </div>
              <ul className="flex flex-col gap-2">
                {group.map((item) => {
                  const extras = item.alterName ? item.fullTitle || "" : fullTitleExtras(item.fullTitle, item.titleName);
                  return (
                    <li key={item.hashtag} className="flex gap-3 rounded-lg border border-nh-border bg-nh-surface-2 p-2">
                      <div className="w-12 shrink-0">
                        <NhCover item={item} size="sm" label={false} />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex items-center gap-2 font-mono text-[10px] tracking-wider text-nh-text-3">
                          <span className="text-nh-accent">{itemLabel(item)}</span>
                          <span>{siteName(item.source)}</span>
                          <a
                            href={itemUrl(item)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`inline-flex items-center gap-0.5 rounded-sm hover:text-nh-text-1 ${FOCUS_RING}`}
                          >
                            open <ArrowUpRight className="size-3" aria-hidden />
                          </a>
                        </div>
                        <div className="font-display text-sm font-bold text-nh-text-1">
                          {item.alterName || item.titleName}
                        </div>
                        {extras && <div className="break-words font-mono text-[10px] leading-snug text-nh-text-3">{extras}</div>}
                        <div className="font-mono text-[10px] text-nh-text-3">
                          {item.pages}p · {readTimes(item.readCount)}
                          {item.series && ` · already in a series of ${item.series.size}`}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
