"use client";

// A title's series in its details: every part in reading order, which ones
// are read, and a way out for a title the names put in by mistake. The
// gallery shows a series as one card that opens where the reader is in it;
// this is how the other parts are reached from there.

import { useEffect, useState } from "react";
import { Layers } from "lucide-react";
import { NhCover } from "./Primitives";
import { getSeriesAction, leaveSeriesAction } from "../app/actions";
import { itemLabel, type Item } from "../lib/data";
import { cn } from "@/lib/utils";

export function SeriesStrip({ item, onOpen, onError, onLeft }: {
  item: Item;
  onOpen: (part: Item) => void;
  /** A failure, for the details' status line. */
  onError: (text: string) => void;
  /** The title was taken out of its series: the gallery's cards are out of date. */
  onLeft?: () => void;
}) {
  const [parts, setParts] = useState<Item[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSeriesAction(item.hashtag)
      .then((r) => { if (!cancelled) setParts(r); })
      .catch(console.error);
    return () => { cancelled = true; };
  }, [item.hashtag]);

  if (left) {
    return (
      <p role="status" className="mx-4 mt-3.5 font-mono text-[10.5px] text-nh-text-3">
        Taken out of the series: it is shown on its own from now on.
      </p>
    );
  }
  if (parts.length < 2) return null;

  const leave = async () => {
    setBusy(true);
    try {
      const res = await leaveSeriesAction(item.hashtag);
      if ("error" in res) onError(res.error);
      else {
        setLeft(true);
        onLeft?.();
      }
    } catch (e) {
      console.error("leaving a series failed:", e);
      onError("Could not save that. Try again.");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const read = parts.filter((p) => p.readCount > 0).length;
  return (
    <section aria-label={`Series of ${parts.length} parts`} className="mt-3.5">
      <div className="flex items-baseline gap-2 px-4 pb-2">
        <Layers aria-hidden className="size-3 self-center text-nh-text-3" strokeWidth={2} />
        <span className="font-mono text-[9.5px] uppercase tracking-widest text-nh-text-3">
          series · {parts.length} parts · {read} read
        </span>
        <div className="flex-1" />
        {!confirm && (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="rounded-sm font-mono text-[9.5px] text-nh-text-3 underline-offset-2 outline-hidden hover:text-nh-text-1 hover:underline focus-visible:ring-2 focus-visible:ring-nh-accent"
          >
            not part of this series…
          </button>
        )}
      </div>
      {confirm && (
        <div className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-md border border-nh-border px-2.5 py-2">
          <span className="font-mono text-[10.5px] text-nh-text-2">
            Take {itemLabel(item)} out of this series for good?
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={leave}
            disabled={busy}
            className="rounded-md bg-nh-pill px-2 py-1 font-mono text-[10.5px] text-nh-text-1 outline-hidden hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-nh-accent disabled:opacity-60"
          >
            {busy ? "saving…" : "take it out"}
          </button>
          <button
            type="button"
            onClick={() => setConfirm(false)}
            disabled={busy}
            className="rounded-md px-2 py-1 font-mono text-[10.5px] text-nh-text-3 outline-hidden hover:text-nh-text-1 focus-visible:ring-2 focus-visible:ring-nh-accent"
          >
            cancel
          </button>
        </div>
      )}
      <ol className="flex gap-2 overflow-x-auto px-4 pb-3">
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
    </section>
  );
}
