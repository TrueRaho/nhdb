"use client";

import { memo } from "react";
import { BookOpen, Eye, Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { NhCover } from "./Primitives";
import { useRovingFocus } from "./useRovingFocus";
import { cn, daysAgoLabel } from "../lib/utils";
import type { Item, SeriesBadge } from "../lib/data";

type Density = "comfortable" | "compact";

/**
 * Why a card is in the results although it does not carry the selected tags:
 * a related tag widened the query, or its tags were inferred (ghost tags).
 */
export type WidenedBy = "related" | "inferred";

/** "12 of 40 titles", plus how many of the 12 only the widening brought in. */
/**
 * "40 of 734 titles", plus how many cards they take when series are folded
 * (`total` then counts cards and `titles` the titles) and how many the
 * widening added.
 */
export function resultCount(total: number, totalEver: number, baseTotal: number | undefined, titles?: number): string {
  const matching = titles ?? total;
  const widened = baseTotal !== undefined && matching > baseTotal ? matching - baseTotal : 0;
  const cards = titles !== undefined && total < titles ? ` · ${total} cards` : "";
  return `${matching} of ${totalEver} titles${cards}${widened ? ` · ${widened} via related or inferred tags` : ""}`;
}

const overlayBadgeClass =
  "h-auto rounded-sm border-0 px-1.5 py-[3px] font-mono text-[9.5px] font-medium leading-none tracking-wider text-white/90 backdrop-blur-[4px] [&>svg]:size-[9px]! [&>svg]:opacity-85";

const WIDENED_HINT: Record<WidenedBy, string> = {
  related: "Not tagged with your selection: matched through a related tag",
  inferred: "Not tagged with your selection: its tags were inferred from similar titles",
};

/** "series · 3", or "2 of 3" when the query matched only some of the parts. */
export function seriesBadge(series: SeriesBadge): string {
  return series.matching !== undefined && series.matching < series.size
    ? `${series.matching} of ${series.size}`
    : `series · ${series.size}`;
}

function seriesHint(series: SeriesBadge): string {
  if (series.matching === undefined) return `One of ${series.size} parts of a series`;
  return series.matching < series.size
    ? `${series.matching} of the ${series.size} parts of this series match; opens where you are in it`
    : `A series of ${series.size} parts; opens where you are in it`;
}

/** How many covers load at once instead of lazily: the first rows of either grid. */
export const EAGER_COVERS = 6;

/**
 * The tags a card shows: those the query is about first (selected or added by
 * related tags), then the title's own order. Without this a card picked for
 * "glasses" showed four other tags, and why it matched was nowhere to be seen.
 */
export function cardTags(tags: string[], active: ReadonlySet<string> | undefined, n: number): string[] {
  if (!active || active.size === 0) return tags.slice(0, n);
  return [...tags.filter((t) => active.has(t)), ...tags.filter((t) => !active.has(t))].slice(0, n);
}

export const GalleryCard = memo(function GalleryCard({
  item, onOpen, onTagClick, onArtistClick, density, widenedBy, activeTags, eager,
}: {
  item: Item; onOpen: (i: Item) => void;
  /** A tag chip: adds the tag to the filter, or takes it out when it is in `activeTags`. */
  onTagClick: (t: string) => void;
  /** The artist line: filters the collection by that artist. */
  onArtistClick: (name: string) => void;
  density: Density;
  widenedBy?: WidenedBy;
  /** Tags the current query selects or widens by; shown first and lit. */
  activeTags?: ReadonlySet<string>;
  eager?: boolean | "high";
}) {
  const showLastRead = item.lastReadAt != null;
  const lastReadStr = showLastRead ? daysAgoLabel(item.lastReadAt, "short") : "";
  const showRead = item.readCount > 0;
  const isCompact = density === "compact";
  const tagsToShow = isCompact ? [] : cardTags(item.tags, activeTags, 4);
  const name = item.alterName || item.titleName;
  const artist = item.artists[0];
  const roving = useRovingFocus((artist ? 1 : 0) + tagsToShow.length);
  const tagIndex = artist ? 1 : 0;
  const folded = item.series?.matching !== undefined;

  return (
    <div
      className="group/card relative flex flex-col gap-1.5 min-w-0"
      style={{ contentVisibility: "auto", containIntrinsicSize: "0 300px" } as React.CSSProperties}
    >
      <div className={cn("relative", folded && "mt-1.5")}>
        {/* A folded series reads as a stack: the edges of the parts behind it. */}
        {folded && (
          <>
            <div aria-hidden className="absolute inset-x-3 -top-1.5 h-3 rounded-t-[var(--nh-radius-card)] border border-nh-border bg-nh-surface-2 opacity-60" />
            <div aria-hidden className="absolute inset-x-1.5 -top-0.75 h-3 rounded-t-[var(--nh-radius-card)] border border-nh-border bg-nh-surface-2" />
          </>
        )}
        <NhCover item={item} size={isCompact ? "sm" : "card"} eager={eager} />
        {item.series && (
          <Badge
            className={cn(overlayBadgeClass, "absolute top-1.5 left-1.5")}
            style={{ background: "rgba(0,0,0,0.55)" }}
            title={seriesHint(item.series)}
          >
            <Layers strokeWidth={2} aria-hidden />
            {seriesBadge(item.series)}
            <span className="sr-only">: {seriesHint(item.series)}</span>
          </Badge>
        )}
        <div className="absolute top-1.5 right-1.5 flex flex-col items-end gap-1">
          <Badge className={overlayBadgeClass} style={{ background: "rgba(0,0,0,0.55)" }}>
            <BookOpen strokeWidth={2} aria-hidden />
            {item.pages}p
            <span className="sr-only"> pages</span>
          </Badge>
          {showRead && (
            <Badge
              className={overlayBadgeClass}
              style={{ background: "rgba(0,0,0,0.55)", color: "var(--nh-accent)" }}
            >
              <Eye strokeWidth={2} aria-hidden />
              {item.readCount}
              <span className="sr-only"> {item.readCount === 1 ? "read" : "reads"}</span>
            </Badge>
          )}
        </div>
        {widenedBy && (
          <div
            title={WIDENED_HINT[widenedBy]}
            className="absolute bottom-1.5 left-1.5 rounded-sm border border-dashed border-white/55 px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-wider text-white/85 backdrop-blur-xs"
            style={{ background: "rgba(0,0,0,0.6)" }}
          >
            {widenedBy}
            <span className="sr-only">: {WIDENED_HINT[widenedBy]}</span>
          </div>
        )}
        {showLastRead && (
          <div
            className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-sm font-mono text-[8.5px] uppercase tracking-wider text-white/70 backdrop-blur-xs"
            style={{ background: "rgba(0,0,0,0.6)" }}
          >
            read · {lastReadStr}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-0.75 px-px min-w-0">
        {/* The title is the card's button; its ::after stretches over the whole
            card, so a click anywhere opens it and a keyboard reaches it. The
            tags sit above that layer as buttons of their own. */}
        <button
          type="button"
          onClick={() => onOpen(item)}
          className="block min-w-0 cursor-pointer truncate text-left font-display font-semibold text-nh-text-1 outline-hidden group-hover/card:text-nh-accent after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-nh-accent focus-visible:after:ring-offset-2 focus-visible:after:ring-offset-nh-bg"
          style={{ fontSize: isCompact ? 12 : 13.5, lineHeight: 1.2, letterSpacing: "-0.01em" }}
        >
          {name}
        </button>
        {/* Above the title's stretched ::after, so its buttons get their own
            clicks; the row itself lets clicks through to the card. One Tab
            stop for the lot, arrows inside. */}
        {(artist || tagsToShow.length > 0) && (
          <div
            {...roving.toolbar}
            aria-label={`Filter by the artist or a tag of ${name}`}
            className="pointer-events-none relative z-10 flex min-w-0 flex-col gap-0.75"
          >
            {artist && (
              <button
                type="button"
                {...roving.item(0)}
                onClick={() => onArtistClick(artist)}
                title={`Filter by ${artist}`}
                className="pointer-events-auto w-fit max-w-full cursor-pointer truncate rounded-sm text-left font-mono lowercase text-nh-accent outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-nh-accent"
                style={{ fontSize: 10, lineHeight: 1.2, letterSpacing: "0.03em" }}
              >
                {artist}
              </button>
            )}
            {tagsToShow.length > 0 && (
              <div className="flex flex-wrap gap-0.75 mt-0.5 max-h-8 overflow-hidden">
                {tagsToShow.map((t, i) => {
                  const on = activeTags?.has(t) ?? false;
                  return (
                    <button
                      key={t}
                      type="button"
                      {...roving.item(tagIndex + i)}
                      onClick={() => onTagClick(t)}
                      aria-pressed={on}
                      title={on ? `Stop filtering by ${t}` : `Filter by ${t}`}
                      className={cn(
                        "pointer-events-auto rounded-sm px-1.5 py-[2.5px] font-mono text-[9px] leading-none tracking-wide outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent",
                        on
                          ? "bg-nh-accent-soft text-nh-accent ring-1 ring-inset ring-nh-accent/40"
                          : "bg-nh-pill text-nh-text-3 hover:text-nh-text-1",
                      )}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export function GalleryGrid({ items, onOpen, onTagClick, onArtistClick, density, widened, activeTags }: {
  items: Item[]; onOpen: (i: Item) => void; onTagClick: (t: string) => void;
  onArtistClick: (name: string) => void; density: Density;
  widened?: ReadonlyMap<number, WidenedBy>;
  activeTags?: ReadonlySet<string>;
}) {
  const cols = density === "compact" ? "grid-cols-3" : "grid-cols-2";
  const gap = density === "compact" ? "gap-2" : "gap-2.5";
  return (
    <div className={`grid ${cols} ${gap} px-3 pb-6`}>
      {items.map((item, i) => (
        <GalleryCard
          key={item.hashtag} item={item} onOpen={onOpen} onTagClick={onTagClick} onArtistClick={onArtistClick}
          density={density} widenedBy={widened?.get(item.hashtag)} activeTags={activeTags}
          eager={i < 2 ? "high" : i < EAGER_COVERS}
        />
      ))}
    </div>
  );
}

/**
 * A query that failed, with a way to run it again. It used to say "adjust
 * filters to retry", which sent the user off to change what they had asked for.
 */
export function QueryFailed({ onRetry, loading, className }: {
  onRetry: () => void; loading: boolean; className?: string;
}) {
  return (
    <div role="alert" className={cn("flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[#ff6b6b]", className)}>
      <span>could not load the titles — what you see may be out of date</span>
      <button
        type="button"
        onClick={onRetry}
        disabled={loading}
        className="rounded-sm bg-nh-pill px-2 py-0.5 text-nh-text-2 hover:text-nh-text-1 disabled:opacity-60"
      >
        {loading ? "retrying…" : "retry"}
      </button>
    </div>
  );
}
