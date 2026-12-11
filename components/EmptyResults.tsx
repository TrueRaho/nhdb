"use client";

import Link from "next/link";
import { Check, Plus, Server } from "lucide-react";
import { cn } from "@/lib/utils";

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";

/**
 * What the gallery shows instead of cards. An empty library and an empty
 * result are different situations: the first needs a way in (a scraper host,
 * then titles), the second a way back (clear the search and filters). Both
 * used to read "no results · adjust filters".
 */
export function EmptyResults({ libraryEmpty, hasScraperHost, onAdd, onClear }: {
  libraryEmpty: boolean;
  hasScraperHost: boolean;
  onAdd: () => void;
  onClear: () => void;
}) {
  if (!libraryEmpty) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <p className="font-display text-lg font-bold text-nh-text-1">No titles match</p>
        <p className="max-w-sm text-sm text-pretty text-nh-text-2">
          Nothing in your library fits this search and these filters together.
        </p>
        <button
          type="button"
          onClick={onClear}
          className={cn("mt-1 rounded-lg border border-nh-border-strong px-3.5 py-2 font-display text-[13px] font-semibold text-nh-text-1 hover:bg-nh-pill", FOCUS_RING)}
        >
          Clear search and filters
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 px-5 py-12">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-nh-text-1">Your library is empty</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-pretty text-nh-text-2">
          Titles come from gallery pages on any site: paste a link, and your scraper reads the title, artists and tags.
        </p>
      </div>
      <ol className="flex flex-col gap-3">
        <li className="flex gap-3 rounded-xl border border-nh-border bg-nh-surface p-4">
          <StepMark n={1} done={hasScraperHost} />
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-display text-[15px] font-semibold text-nh-text-1">Connect a scraper</span>
            {hasScraperHost ? (
              <span className="text-sm text-nh-text-2">Done: titles can be read.</span>
            ) : (
              <>
                <span className="text-sm text-pretty text-nh-text-2">
                  Titles are read by a small server you run yourself, on your computer or a free host.
                </span>
                <Link
                  href="/account"
                  prefetch={false}
                  className={cn("mt-1 inline-flex w-fit items-center gap-1.5 rounded-md text-sm font-semibold text-nh-accent underline-offset-4 hover:underline", FOCUS_RING)}
                >
                  <Server aria-hidden className="size-3.5" />
                  Set it up on your account page
                </Link>
              </>
            )}
          </div>
        </li>
        <li className="flex gap-3 rounded-xl border border-nh-border bg-nh-surface p-4">
          <StepMark n={2} done={false} />
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-display text-[15px] font-semibold text-nh-text-1">Add titles</span>
            <span className="text-sm text-pretty text-nh-text-2">Paste one link or a whole list of them.</span>
            <button
              type="button"
              onClick={onAdd}
              disabled={!hasScraperHost}
              className={cn(
                "mt-1.5 inline-flex w-fit items-center gap-1.5 rounded-lg bg-nh-accent px-3.5 py-2 font-display text-[13px] font-bold text-[#0a0a0a] hover:bg-nh-accent/90 disabled:opacity-40",
                FOCUS_RING,
              )}
            >
              <Plus aria-hidden className="size-3.5" strokeWidth={2.4} />
              Add titles
            </button>
          </div>
        </li>
      </ol>
    </div>
  );
}

function StepMark({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-full border font-mono text-[11px] font-semibold",
        done ? "border-[#5ac878]/50 bg-[rgba(90,200,120,0.12)] text-[#5ac878]" : "border-nh-accent/40 bg-nh-accent-soft text-nh-accent",
      )}
    >
      {done ? <Check aria-label="done" className="size-3.5" strokeWidth={2.6} /> : n}
    </span>
  );
}
