"use client";

import { memo } from "react";
import { BookOpen, Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { NhCover } from "./Primitives";
import { daysAgoLabel } from "../lib/utils";
import type { Item } from "../lib/data";

type Density = "comfortable" | "compact";

/**
 * Why a card is in the results although it does not carry the selected tags:
 * a related tag widened the query, or its tags were inferred (ghost tags).
 */
export type WidenedBy = "related" | "inferred";

/** "12 of 40 titles", plus how many of the 12 only the widening brought in. */
export function resultCount(total: number, totalEver: number, baseTotal: number | undefined): string {
  const widened = baseTotal !== undefined && total > baseTotal ? total - baseTotal : 0;
  return `${total} of ${totalEver} titles${widened ? ` · ${widened} via related or inferred tags` : ""}`;
}

const overlayBadgeClass =
  "h-auto rounded-sm border-0 px-1.5 py-[3px] font-mono text-[9.5px] font-medium leading-none tracking-wider text-white/90 backdrop-blur-[4px] [&>svg]:size-[9px]! [&>svg]:opacity-85";

const WIDENED_HINT: Record<WidenedBy, string> = {
  related: "Not tagged with your selection: matched through a related tag",
  inferred: "Not tagged with your selection: its tags were inferred from similar titles",
};

export const GalleryCard = memo(function GalleryCard({ item, onOpen, onTagClick, density, widenedBy }: {
  item: Item; onOpen: (i: Item) => void; onTagClick: (t: string) => void; density: Density;
  widenedBy?: WidenedBy;
}) {
  const showLastRead = item.lastReadAt != null;
  const lastReadStr = showLastRead ? daysAgoLabel(item.lastReadAt, "short") : "";
  const showRead = item.readCount > 0;
  const isCompact = density === "compact";
  const tagsToShow = isCompact ? item.tags.slice(0, 3) : item.tags.slice(0, 4);
  const name = item.alterName || item.titleName;

  return (
    <div
      className="group/card relative flex flex-col gap-1.5 min-w-0"
      style={{ contentVisibility: "auto", containIntrinsicSize: "0 300px" } as React.CSSProperties}
    >
      <div className="relative">
        <NhCover item={item} size={isCompact ? "sm" : "card"} />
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
        <div
          className="font-mono lowercase truncate text-nh-accent"
          style={{ fontSize: 10, lineHeight: 1.2, letterSpacing: "0.03em" }}
        >
          {item.artists[0]}
        </div>
        {!isCompact && tagsToShow.length > 0 && (
          <div className="relative z-10 flex flex-wrap gap-0.75 mt-0.5 max-h-8 overflow-hidden" role="group" aria-label={`Tags of ${name}`}>
            {tagsToShow.map(t => (
              <button
                key={t}
                type="button"
                onClick={() => onTagClick(t)}
                title={`Filter by ${t}`}
                className="rounded-sm bg-nh-pill px-1.5 py-[2.5px] font-mono text-[9px] leading-none tracking-wide text-nh-text-3 hover:text-nh-text-1 outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent"
              >
                {t}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

export function GalleryGrid({ items, onOpen, onTagClick, density, widened }: {
  items: Item[]; onOpen: (i: Item) => void; onTagClick: (t: string) => void; density: Density;
  widened?: ReadonlyMap<number, WidenedBy>;
}) {
  const cols = density === "compact" ? "grid-cols-3" : "grid-cols-2";
  const gap = density === "compact" ? "gap-2" : "gap-2.5";
  return (
    <div className={`grid ${cols} ${gap} px-3 pb-6`}>
      {items.map(item => (
        <GalleryCard
          key={item.hashtag} item={item} onOpen={onOpen} onTagClick={onTagClick} density={density}
          widenedBy={widened?.get(item.hashtag)}
        />
      ))}
    </div>
  );
}
