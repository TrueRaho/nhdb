"use client";

// A title's series in its details: every part in reading order, which ones
// are read, and the user's say over it — add a title to the series (or start
// one with a title that is in none), move this part earlier or later, go back
// to the order the names give, or take a title the names put in by mistake
// out. The gallery shows a series as one card that opens where the reader is
// in it; this is how the other parts are reached from there.

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Layers } from "lucide-react";
import { NhCover } from "./Primitives";
import { SeriesPicker } from "./SeriesPicker";
import { getSeriesAction, leaveSeriesAction, moveSeriesPartAction, resetSeriesOrderAction } from "../app/actions";
import { itemLabel, type Item } from "../lib/data";
import { cn } from "@/lib/utils";

const LINK_BUTTON =
  "rounded-sm font-mono text-[9.5px] text-nh-text-3 underline-offset-2 outline-hidden hover:text-nh-text-1 hover:underline focus-visible:ring-2 focus-visible:ring-nh-accent disabled:opacity-50 disabled:hover:no-underline";
const SMALL_BUTTON =
  "rounded-md px-2 py-1 font-mono text-[10.5px] outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent disabled:opacity-60";

type Mode = "idle" | "pick" | "leave";

export function SeriesStrip({ item, onOpen, onError, onChange }: {
  item: Item;
  onOpen: (part: Item) => void;
  /** A failure, for the details' status line. */
  onError: (text: string) => void;
  /** The series changed (a title joined or left, a part moved): the gallery's cards are out of date. */
  onChange?: () => void;
}) {
  const [parts, setParts] = useState<Item[]>([]);
  const [customOrder, setCustomOrder] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await getSeriesAction(item.hashtag);
    setParts(r.parts);
    setCustomOrder(r.customOrder);
    setLoaded(true);
    return r.parts;
  }, [item.hashtag]);

  // The details key the strip by title, so another title starts from scratch.
  useEffect(() => {
    let cancelled = false;
    getSeriesAction(item.hashtag)
      .then((r) => {
        if (cancelled) return;
        setParts(r.parts);
        setCustomOrder(r.customOrder);
        setLoaded(true);
      })
      .catch(console.error);
    return () => { cancelled = true; };
  }, [item.hashtag]);

  /** Run one change to the series, then show it as it is now. */
  const change = async (what: string, run: () => Promise<{ ok: true } | { error: string }>, done: (now: Item[]) => string) => {
    setBusy(true);
    try {
      const res = await run();
      if ("error" in res) { onError(res.error); return; }
      const now = await load();
      setMode("idle");
      setNotice(done(now));
      onChange?.();
    } catch (e) {
      console.error(`${what} failed:`, e);
      onError("Could not save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const joined = async (text: string) => {
    setMode("idle");
    setNotice(text);
    try { await load(); } catch (e) { console.error(e); }
    onChange?.();
  };

  if (!loaded) return null;
  const inSeries = parts.length > 1;
  const status = notice && <p role="status" className="px-4 pb-2 font-mono text-[10.5px] text-nh-text-3">{notice}</p>;
  const picker = mode === "pick" && (
    <SeriesPicker
      item={item}
      parts={inSeries ? parts : []}
      onDone={joined}
      onCancel={() => setMode("idle")}
      onError={onError}
    />
  );

  if (!inSeries) {
    return (
      <section aria-label="Series" className="mt-3.5">
        <div className="flex items-baseline gap-2 px-4 pb-2">
          <Layers aria-hidden className="size-3 self-center text-nh-text-3" strokeWidth={2} />
          <span className="font-mono text-[9.5px] uppercase tracking-widest text-nh-text-3">series</span>
          <div className="flex-1" />
          {mode !== "pick" && (
            <button type="button" onClick={() => { setNotice(null); setMode("pick"); }} className={LINK_BUTTON}>
              add to a series…
            </button>
          )}
        </div>
        {picker}
        {status}
      </section>
    );
  }

  const at = parts.findIndex((p) => p.hashtag === item.hashtag);
  const read = parts.filter((p) => p.readCount > 0).length;
  const move = (step: -1 | 1) => change(
    "moving a part",
    () => moveSeriesPartAction(item.hashtag, step),
    (now) => `This part is now ${now.findIndex((p) => p.hashtag === item.hashtag) + 1} of ${now.length}.`,
  );
  return (
    <section aria-label={`Series of ${parts.length} parts`} className="mt-3.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-2">
        <Layers aria-hidden className="size-3 self-center text-nh-text-3" strokeWidth={2} />
        <span className="font-mono text-[9.5px] uppercase tracking-widest text-nh-text-3">
          series · {parts.length} parts · {read} read
        </span>
        <div className="flex-1" />
        {mode === "idle" && (
          <>
            <button type="button" onClick={() => { setNotice(null); setMode("pick"); }} className={LINK_BUTTON}>
              add a title…
            </button>
            <button type="button" onClick={() => { setNotice(null); setMode("leave"); }} className={LINK_BUTTON}>
              not part of this series…
            </button>
          </>
        )}
      </div>
      {mode === "leave" && (
        <div className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-md border border-nh-border px-2.5 py-2">
          <span className="font-mono text-[10.5px] text-nh-text-2">
            Take {itemLabel(item)} out of this series for good?
          </span>
          <div className="flex-1" />
          <button
            type="button"
            disabled={busy}
            onClick={() => change(
              "leaving a series",
              () => leaveSeriesAction(item.hashtag),
              () => "Taken out of the series: it is shown on its own from now on.",
            )}
            className={`${SMALL_BUTTON} bg-nh-pill text-nh-text-1 hover:bg-white/10`}
          >
            {busy ? "saving…" : "take it out"}
          </button>
          <button type="button" onClick={() => setMode("idle")} disabled={busy} className={`${SMALL_BUTTON} text-nh-text-3 hover:text-nh-text-1`}>
            cancel
          </button>
        </div>
      )}
      {picker}
      <ol className="flex gap-2 overflow-x-auto px-4 pb-2">
        {parts.map((part, i) => {
          const current = part.hashtag === item.hashtag;
          const label = `Part ${i + 1}: ${part.alterName || part.titleName}${part.readCount > 0 ? ", read" : ", unread"}`;
          return (
            <li key={part.hashtag} className="w-20 shrink-0">
              <button
                type="button"
                onClick={() => { if (!current) onOpen(part); }}
                aria-current={current ? "true" : undefined}
                aria-label={current ? `${label} (this one)` : label}
                className={cn(
                  "block w-full rounded-md text-left outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent",
                  current ? "cursor-default" : "cursor-pointer",
                )}
              >
                <span className={cn(
                  "block rounded-[var(--nh-radius-card)]",
                  current && "ring-2 ring-nh-accent ring-offset-2 ring-offset-nh-surface",
                  !current && part.readCount > 0 && "opacity-70",
                )}>
                  <NhCover item={part} size="sm" label={false} />
                </span>
                <span className="mt-1 flex items-baseline gap-1 font-mono text-[9.5px]">
                  <span className={current ? "text-nh-accent" : "text-nh-text-1"}>{i + 1}</span>
                  <span className={part.readCount > 0 ? "text-nh-text-3" : "text-nh-accent"}>
                    {current ? "· this" : part.readCount > 0 ? "· read" : "· unread"}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {at >= 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 font-mono text-[9.5px] text-nh-text-3">
          <span>this part:</span>
          <button type="button" disabled={busy || at === 0} onClick={() => move(-1)} aria-label="Move this part earlier" className={cn(LINK_BUTTON, "inline-flex items-center gap-0.5")}>
            <ChevronLeft aria-hidden className="size-3" /> earlier
          </button>
          <button type="button" disabled={busy || at === parts.length - 1} onClick={() => move(1)} aria-label="Move this part later" className={cn(LINK_BUTTON, "inline-flex items-center gap-0.5")}>
            later <ChevronRight aria-hidden className="size-3" />
          </button>
          {customOrder && (
            <button
              type="button"
              disabled={busy}
              onClick={() => change("resetting a series' order", () => resetSeriesOrderAction(item.hashtag), () => "Back to the order the names give.")}
              className={LINK_BUTTON}
            >
              automatic order
            </button>
          )}
        </div>
      )}
      {status}
    </section>
  );
}
