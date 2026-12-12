"use client";

// "Add to a series" in a title's details: find another title of the
// collection by its name, artist or id, and put the two in one series. From a
// title that is not in a series, it joins the series of the title picked (or
// the two start one); from a part of a series, the title picked joins this
// series. Either way a title already in another series leaves it — a title is
// a part of one series (lib/series.ts joinSeries).

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { joinSeriesAction, queryTitlesAction } from "../app/actions";
import { itemLabel, type Item } from "../lib/data";

/** How many titles a search lists: enough to pick from, few enough to scan. */
export const PICK_LIMIT = 8;
const DEBOUNCE_MS = 250;

const SMALL_BUTTON =
  "rounded-md px-2 py-1 font-mono text-[10.5px] outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent disabled:opacity-60";

export function SeriesPicker({ item, parts, onDone, onCancel, onError }: {
  /** The title whose details are open. */
  item: Item;
  /** Its series' parts, itself included; empty when it is in none. */
  parts: readonly Item[];
  /** Joined: what to tell the reader. */
  onDone: (text: string) => void;
  onCancel: () => void;
  onError: (text: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Item[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inSeries = parts.length > 1;
  const taken = new Set(parts.map((p) => p.hashtag).concat(item.hashtag));

  useEffect(() => {
    inputRef.current?.focus();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, []);

  // Searched as the reader types, a moment after the last key; an answer to
  // an earlier query than the latest is dropped.
  const search = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    const q = value.trim();
    const ask = ++asked.current;
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(() => {
      queryTitlesAction({ search: q, limit: PICK_LIMIT + 1, groupSeries: false, sortField: "added-at", sortDir: "desc" })
        .then((res) => { if (ask === asked.current) setResults(res.items.filter((t) => t.hashtag !== item.hashtag).slice(0, PICK_LIMIT)); })
        .catch((e) => {
          console.error("searching for a title failed:", e);
          if (ask === asked.current) onError("Could not search your library. Try again.");
        })
        .finally(() => { if (ask === asked.current) setSearching(false); });
    }, DEBOUNCE_MS);
  };

  // The picked title by its name (an id says nothing to a reader); the open one is "this title".
  const named = (t: Item) => `“${t.alterName || t.titleName}”`;
  const question = (other: Item) => {
    const size = other.series?.size ?? 0;
    if (inSeries) {
      return size > 1
        ? `Add ${named(other)} to this series? It leaves its series of ${size}.`
        : `Add ${named(other)} to this series?`;
    }
    return size > 1
      ? `Add this title to the series of ${named(other)} (${size} parts)?`
      : `Make this title and ${named(other)} one series?`;
  };

  const join = async (other: Item) => {
    setBusy(true);
    try {
      // From a series the title picked joins it; otherwise this title joins the picked one's.
      const res = inSeries ? await joinSeriesAction(other.hashtag, item.hashtag) : await joinSeriesAction(item.hashtag, other.hashtag);
      if ("error" in res) onError(res.error);
      else onDone(inSeries
        ? `Added ${named(other)} to this series.`
        : (other.series?.size ?? 0) > 1
          ? `Added this title to the series of ${named(other)}.`
          : `This title and ${named(other)} are one series: the gallery shows them as one card.`);
    } catch (e) {
      console.error("joining a series failed:", e);
      onError("Could not save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (picked) {
    return (
      <div className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-md border border-nh-border px-2.5 py-2">
        <span className="font-mono text-[10.5px] text-nh-text-2">{question(picked)}</span>
        <div className="flex-1" />
        <button type="button" onClick={() => join(picked)} disabled={busy} className={`${SMALL_BUTTON} bg-nh-pill text-nh-text-1 hover:bg-white/10`}>
          {busy ? "saving…" : "add"}
        </button>
        <button type="button" onClick={() => setPicked(null)} disabled={busy} className={`${SMALL_BUTTON} text-nh-text-3 hover:text-nh-text-1`}>
          back
        </button>
      </div>
    );
  }

  const hint = !query.trim()
    ? "Type a name, an artist or an id."
    : searching ? "searching…"
    : results && results.length === 0 ? "No title matches." : null;
  return (
    <div className="mx-4 mb-2 flex flex-col gap-2 rounded-md border border-nh-border px-2.5 py-2">
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            // Closes the search only — not the sheet or dialog around it.
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
          }}
          aria-label={inSeries ? "Find a title to add to this series" : "Find a title to make a series with"}
          placeholder="name, artist or #id…"
          className="h-auto flex-1 rounded-md border-nh-accent bg-nh-input px-2 py-1 font-mono text-[11px] text-nh-text-1"
        />
        <button type="button" onClick={onCancel} className={`${SMALL_BUTTON} text-nh-text-3 hover:text-nh-text-1`}>
          cancel
        </button>
      </div>
      {hint && <p role="status" className="font-mono text-[10px] text-nh-text-3">{hint}</p>}
      {!searching && results && results.length > 0 && (
        <ul aria-label="Matching titles" className="flex flex-col gap-1">
          {results.map((t) => {
            const here = taken.has(t.hashtag);
            const size = t.series?.size ?? 0;
            const note = here ? "already in this series" : size > 1 ? `in a series of ${size}` : null;
            return (
              <li key={t.hashtag}>
                <button
                  type="button"
                  disabled={here}
                  onClick={() => setPicked(t)}
                  className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left outline-hidden hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-nh-accent disabled:cursor-default disabled:opacity-50"
                >
                  <span className="shrink-0 font-mono text-[10px] text-nh-accent">{itemLabel(t)}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-nh-text-1">{t.alterName || t.titleName}</span>
                  {t.artists[0] && <span className="shrink-0 truncate font-mono text-[10px] text-nh-text-3">{t.artists[0]}</span>}
                  {note && <span className="shrink-0 font-mono text-[10px] text-nh-text-3">· {note}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
