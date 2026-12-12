"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { BookOpen, Eye, ExternalLink, Pencil, RefreshCw, Sparkles, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NhCover } from "./Primitives";
import { daysAgoLabel, readTimes } from "../lib/utils";
import { ORIGINAL_PARODY, isOriginalParody, itemLabel, itemUrl, type Item } from "../lib/data";
import { describeRefresh } from "../lib/item-diff";
import { coverSrc, siteName } from "../lib/sources";
import type { SimilarItem } from "../lib/titles";
import { fullTitleExtras } from "../lib/full-title";
import { getSimilarAction, getTitleAction } from "../app/actions";
import { GhostTagChips } from "./GhostTags";
import { SeriesStrip } from "./SeriesStrip";
import { favoriteKey, type FavoriteKind } from "../lib/favorite";
import { cn } from "@/lib/utils";
import { useSheetDialog } from "./useSheetDialog";
import { useRovingFocus } from "./useRovingFocus";

// The handlers below update the title at once and roll back when the server
// says no. A rejection carries a message written for the reader, which the
// sheet shows in its status line — a rollback alone looked like the click had
// simply not registered.
type Outcome = Promise<unknown> | void;

type DetailModalProps = {
  item: Item | null; onClose: () => void;
  onTagClick: (group: string, val: string) => void;
  onDelete: () => void; onRead: () => Outcome; onOpen: (item: Item) => void;
  onAlterName: (value: string) => Outcome;
  /** Re-scrapes the title; resolves to the stored result, or null when it was dropped. */
  onRefresh: () => Promise<Item | null>;
  embedded?: boolean;
  /** favoriteKey strings of the names that are favourites; stars are hidden without onFavorite. */
  favorites?: ReadonlySet<string>;
  onFavorite?: (kind: FavoriteKind, name: string, on: boolean) => Outcome;
  /** The title left its series: the gallery's folded cards are out of date. */
  onSeriesChange?: () => void;
};

type Status = { tone: "busy" | "done" | "error"; text: string };

const messageOf = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

// Keying the inner component by hashtag resets editing/draft/similar state on
// every item switch without effects.
export function DetailModal({ item, ...rest }: DetailModalProps) {
  if (!item) return null;
  return <DetailModalInner key={item.hashtag} item={item} {...rest} />;
}

function DetailModalInner({
  item, onClose, onTagClick, onDelete, onRead, onOpen, onAlterName, onRefresh, embedded, favorites, onFavorite,
  onSeriesChange,
}: DetailModalProps & { item: Item }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.alterName ?? "");
  const [similar, setSimilar] = useState<SimilarItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  // Deleting takes a second press: it removes the title with its reading
  // history, and the button sits next to the ones pressed every day.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const site = siteName(item.source);

  // Runs an optimistic handler and reports its failure in the status line.
  const attempt = (run: () => Outcome, fallback: string) => {
    const fail = (e: unknown) => setStatus({ tone: "error", text: messageOf(e, fallback) });
    try {
      Promise.resolve(run()).catch(fail);
    } catch (e) {
      fail(e);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setStatus({ tone: "busy", text: `updating from ${site}…` });
    const before = item;
    try {
      const fresh = await onRefresh();
      if (!fresh) setStatus(null);
      else {
        const changes = describeRefresh(before, fresh);
        setStatus({ tone: "done", text: changes ? `updated · ${changes}` : `already up to date with ${site}` });
      }
    } catch (e) {
      console.error("refresh failed:", e);
      setStatus({ tone: "error", text: `could not update: ${messageOf(e, "try again later")}` });
    } finally {
      setRefreshing(false);
    }
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const dragStartY = useRef<number | null>(null);
  useSheetDialog(!embedded, onClose, innerRef);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!embedded) {
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = ""; };
    }
  }, [embedded]);

  useEffect(() => {
    let cancelled = false;
    getSimilarAction(item.hashtag, 8)
      .then((r) => { if (!cancelled) setSimilar(r); })
      .catch(console.error);
    return () => { cancelled = true; };
  }, [item.hashtag]);

  const onDragStart = (e: React.TouchEvent) => {
    dragStartY.current = e.touches[0].clientY;
    if (innerRef.current) innerRef.current.style.transition = "none";
  };

  const onDragMove = (e: React.TouchEvent) => {
    if (dragStartY.current === null || !innerRef.current) return;
    const delta = e.touches[0].clientY - dragStartY.current;
    if (delta > 0) innerRef.current.style.transform = `translateY(${delta}px)`;
  };

  const onDragEnd = (e: React.TouchEvent) => {
    if (dragStartY.current === null || !innerRef.current) return;
    const delta = e.changedTouches[0].clientY - dragStartY.current;
    dragStartY.current = null;
    if (delta > 80) {
      onClose();
    } else {
      innerRef.current.style.transition = "transform 200ms ease";
      innerRef.current.style.transform = "";
    }
  };

  const displayName = item.alterName || item.titleName;
  // Under the heading, what it does not say. A renamed title: the site's whole
  // title. Otherwise: the full printed title with the name written as "…" —
  // circle, event, magazine issue, language (lib/full-title.ts).
  const origName = item.alterName ? item.fullTitle || item.titleName : fullTitleExtras(item.fullTitle, item.titleName);

  const commitEdit = () => {
    setEditing(false);
    if (draft.trim() !== (item.alterName ?? "")) {
      const value = draft.trim();
      attempt(() => onAlterName(value), "Could not save the name. It is back to what it was.");
    }
  };
  const favorite = onFavorite && ((kind: FavoriteKind, name: string, on: boolean) =>
    attempt(() => onFavorite(kind, name, on), "Could not save the favourite. Try again."));

  // "original" is filed as a parody but means "not a parody" (lib/data.ts):
  // shown as a property of the work, not as one more parody chip.
  const original = item.parodies.some(isOriginalParody);
  const parodies = original ? item.parodies.filter((p) => !isOriginalParody(p)) : item.parodies;
  const inner = (
    <div
      ref={innerRef}
      onClick={e => e.stopPropagation()}
      // The phone sheet is plain markup; on desktop the Dialog around it
      // already carries these.
      role={embedded ? undefined : "dialog"}
      aria-modal={embedded ? undefined : true}
      aria-labelledby={embedded ? undefined : `title-${item.hashtag}`}
      tabIndex={embedded ? undefined : -1}
      className={`flex flex-col bg-nh-surface outline-hidden ${embedded ? "absolute inset-0" : "relative"}`}
      style={{
        borderTopLeftRadius: embedded ? 14 : 18,
        borderTopRightRadius: embedded ? 14 : 18,
        borderBottomLeftRadius: embedded ? 14 : 0,
        borderBottomRightRadius: embedded ? 14 : 0,
        ...(embedded ? {} : {
          height: "calc(100% - 30px)",
          animation: "nhSlideUp 320ms cubic-bezier(0.2, 0.8, 0.2, 1)",
          borderTop: "1px solid var(--nh-border)",
        }),
      }}
    >
      {!embedded && (
        <div
          className="flex justify-center pt-2 pb-1 shrink-0 cursor-grab active:cursor-grabbing touch-none"
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
        >
          <div className="w-9 h-1 rounded-sm bg-nh-border-strong" />
        </div>
      )}
      <Button
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label="Close"
        className="absolute top-3.5 right-3.5 z-10 size-7 rounded-md backdrop-blur-md text-white/90 hover:bg-black/60"
        style={{ background: "rgba(0,0,0,0.5)" }}
      >
        <X className="size-3.5" strokeWidth={2} />
      </Button>

      <div className="flex-1 overflow-auto min-h-0">
        <div className="flex gap-3 px-4 pt-3">
          <div className="w-32.5 shrink-0">
            <NhCover item={item} size="large" label={false} />
          </div>
          <div className="flex-1 flex flex-col gap-1 min-w-0">
            <div className="font-mono text-[10px] tracking-wider text-nh-accent">{itemLabel(item)}</div>
            <h2
              id={`title-${item.hashtag}`}
              className="font-display font-bold text-nh-text-1"
              style={{ fontSize: 19, lineHeight: 1.15, letterSpacing: "-0.02em", textWrap: "balance" as never }}
            >
              {displayName}
            </h2>
            {origName && (
              <div className="font-mono text-[10px] leading-snug text-nh-text-3 break-words">
                {origName}
              </div>
            )}
            {editing ? (
              <Input
                ref={inputRef}
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onBlur={commitEdit}
                onKeyDown={e => {
                  if (e.key === "Enter") commitEdit();
                  // Cancels the edit only — not the sheet or dialog around it.
                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(false); }
                }}
                aria-label="Custom name"
                placeholder="custom name…"
                className="h-auto rounded-md bg-nh-input border-nh-accent px-2 py-1 font-mono text-[11px] text-nh-text-1"
              />
            ) : (
              <Button
                variant="outline"
                onClick={() => { setDraft(item.alterName ?? ""); setEditing(true); }}
                className="h-auto justify-start gap-1.5 rounded-md border border-dashed bg-transparent px-2 py-1 font-mono text-[11px] hover:bg-transparent"
                style={{
                  borderColor: "var(--nh-border-strong)",
                  color: "var(--nh-text-3)",
                }}
              >
                <Pencil className="size-2.5" />
                {/* The name itself is the heading already. */}
                {item.alterName ? "edit custom name" : "add custom name…"}
              </Button>
            )}
            <div className="flex gap-2.5 mt-1 flex-wrap">
              <Stat icon={BookOpen} label={`${item.pages} ${item.pages === 1 ? "page" : "pages"}`} />
              <Stat icon={Eye} label={readTimes(item.readCount)} accent={item.readCount > 0} />
              {original && (
                <button
                  type="button"
                  onClick={() => onTagClick("parodies", ORIGINAL_PARODY)}
                  title="Not a parody — show every original work"
                  className="inline-flex items-center gap-1 rounded-sm bg-nh-pill px-1.5 py-1 font-mono text-[11px] font-semibold text-nh-text-1 outline-hidden hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-nh-accent"
                >
                  <Sparkles aria-hidden className="size-2.5 text-nh-text-2" strokeWidth={1.8} />
                  original work
                </button>
              )}
            </div>
          </div>
        </div>

        <div
          className="grid grid-cols-3 gap-px mt-3.5 mx-4 rounded-lg overflow-hidden"
          style={{ background: "var(--nh-border)" }}
        >
          <DateCell label="uploaded" days={item.uploadedAt} fmt={daysAgoLabel} />
          <DateCell label="added" days={item.addedAt} fmt={daysAgoLabel} />
          <DateCell label="last read" days={item.lastReadAt} fmt={daysAgoLabel} />
        </div>

        <SeriesStrip
          key={item.hashtag} item={item} onOpen={onOpen} onChange={onSeriesChange}
          onError={(text) => setStatus({ tone: "error", text })}
        />

        <div className="flex flex-col gap-3.5 p-4">
          {(["parodies", "characters", "artists", "groups", "tags"] as const).map((kind) => (
            <ChipGroup
              key={kind} kind={kind} items={kind === "parodies" ? parodies : item[kind]} color={CHIP_COLOR[kind]}
              onTagClick={onTagClick} favorites={favorites} onFavorite={favorite}
            />
          ))}
          <GhostTagChips hashtag={item.hashtag} onTagClick={onTagClick} />
        </div>

        {similar.length > 0 && (
          <div className="mt-2">
            <div className="px-4 pb-2 font-mono text-[9.5px] uppercase tracking-widest text-nh-text-3">
              similar by tag overlap · {similar.length}
            </div>
            <div className="flex gap-2 px-4 pb-3 overflow-x-auto">
              {similar.map(s => (
                <button
                  type="button"
                  key={s.hashtag}
                  onClick={async () => {
                    try {
                      const full = await getTitleAction(s.hashtag);
                      if (full) onOpen(full);
                      else setStatus({ tone: "error", text: "That title is no longer in your collection." });
                    } catch (e) {
                      console.error("opening a similar title failed:", e);
                      setStatus({ tone: "error", text: "Could not open that title. Try again." });
                    }
                  }}
                  className="w-26 shrink-0 cursor-pointer rounded-md text-left outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent"
                >
                  <span className="relative block w-full aspect-350/500 rounded-(--nh-radius-card) overflow-hidden bg-nh-pill">
                    {coverSrc(s.imageLink, s.url) && (
                      <Image src={coverSrc(s.imageLink, s.url)} alt="" fill unoptimized sizes="104px" className="object-cover object-top" />
                    )}
                  </span>
                  <span className="mt-1 block font-display font-semibold text-[11px] text-nh-text-1 truncate">
                    {s.alterName || s.titleName}
                  </span>
                  <span className="block font-mono text-[9px] text-nh-text-3">
                    {s.shared} shared tags
                  </span>
                  {s.sharedTags.length > 0 && (
                    // The rarest of them: what the two titles have in common
                    // that most of the collection does not.
                    <span className="line-clamp-2 break-words font-mono text-[9px] leading-snug text-nh-text-2" title={s.sharedTags.join(", ")}>
                      {s.sharedTags.join(" · ")}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mounted throughout: a live region announces what changes inside it. */}
      <div aria-live="polite" className="shrink-0 px-4">
        {status && (
          <p
            role={status.tone === "error" ? "alert" : undefined}
            className="flex items-start gap-2 border-t border-nh-border pt-2 font-mono text-[11px] leading-snug"
            style={{ color: status.tone === "error" ? "#ff6b6b" : status.tone === "done" ? "var(--nh-accent)" : "var(--nh-text-2)" }}
          >
            <span className="min-w-0 flex-1">{status.text}</span>
            {status.tone !== "busy" && (
              <button
                type="button"
                onClick={() => setStatus(null)}
                aria-label="Dismiss"
                className="-mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm text-nh-text-3 hover:text-nh-text-1"
              >
                <X aria-hidden className="size-3" />
              </button>
            )}
          </p>
        )}
      </div>

      {confirmDelete ? (
        <div
          role="alertdialog"
          aria-labelledby={`delete-${item.hashtag}`}
          className="shrink-0 flex flex-wrap items-center gap-2 border-t border-nh-border px-3.5 pt-2.5 pb-3.5"
        >
          <p id={`delete-${item.hashtag}`} className="min-w-0 basis-full text-sm leading-snug text-nh-text-1 sm:flex-1 sm:basis-48">
            Delete this title? Its reading history goes with it.
          </p>
          <Button
            autoFocus
            variant="outline"
            onClick={() => setConfirmDelete(false)}
            className="h-11 flex-1 rounded-[10px] border-nh-border-strong bg-nh-input px-4 sm:flex-none font-display text-sm font-semibold text-nh-text-1"
          >
            Keep
          </Button>
          <Button
            onClick={() => { setConfirmDelete(false); onDelete(); }}
            className="h-11 flex-1 rounded-[10px] bg-destructive px-4 sm:flex-none font-display text-sm font-bold text-white hover:bg-destructive/90"
          >
            <Trash2 aria-hidden className="size-4" /> Delete
          </Button>
        </div>
      ) : (
      <div
        className="shrink-0 flex gap-2 px-3.5 pt-2.5 pb-3.5"
        style={{ background: "linear-gradient(to bottom, transparent, var(--nh-surface) 30%)" }}
      >
        <Button
          onClick={() => setConfirmDelete(true)}
          variant="outline"
          size="icon"
          aria-label="Delete title"
          title="Delete title"
          className="size-11 rounded-[10px] border bg-nh-input shrink-0 hover:text-destructive"
          style={{ borderColor: "var(--nh-border-strong)" }}
        >
          <Trash2 aria-hidden className="size-4 text-nh-text-3" />
        </Button>
        <Button
          onClick={handleRefresh}
          disabled={refreshing}
          variant="outline"
          size="icon"
          aria-label={`Update the details from ${site}`}
          title={`Update the details from ${site}`}
          className="size-11 rounded-[10px] border bg-nh-input shrink-0"
          style={{ borderColor: "var(--nh-border-strong)" }}
        >
          <RefreshCw aria-hidden className={`size-4 text-nh-text-3 ${refreshing ? "animate-spin" : ""}`} />
        </Button>
        <a
          href={itemUrl(item)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => attempt(onRead, "Could not record this read. Try again later.")}
          className="flex-1 h-11 rounded-[10px] bg-nh-accent text-[#0a0a0a] flex items-center justify-center gap-2 font-display font-extrabold text-sm no-underline"
          style={{ letterSpacing: "-0.01em" }}
        >
          <span>read on {site}</span>
          <ExternalLink aria-hidden className="size-3.5" strokeWidth={2.2} />
        </a>
      </div>
      )}
    </div>
  );

  if (embedded) return inner;
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-110 flex flex-col justify-end"
      style={{ background: "rgba(0,0,0,0.6)", animation: "nhFadeIn 200ms ease" }}
    >
      {inner}
    </div>
  );
}

const CHIP_COLOR: Record<FavoriteKind, string> = {
  parodies: "var(--nh-text-1)", characters: "var(--nh-text-1)", artists: "var(--nh-accent)",
  groups: "var(--nh-text-2)", tags: "var(--nh-text-2)",
};

// A chip is two buttons: the name filters the collection by it, as before; the
// star beside it adds the name to favourites (or removes it). The group is one
// Tab stop; the arrows move between its buttons.
function ChipGroup({ kind, items, color, onTagClick, favorites, onFavorite }: {
  kind: FavoriteKind; items: string[]; color: string;
  onTagClick: (group: string, val: string) => void;
  favorites?: ReadonlySet<string>;
  onFavorite?: (kind: FavoriteKind, name: string, on: boolean) => void;
}) {
  const per = onFavorite ? 2 : 1;
  const roving = useRovingFocus(items.length * per);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <div id={`chips-${kind}`} className="font-mono text-[9.5px] uppercase tracking-widest text-nh-text-3">{kind}</div>
      <div {...roving.toolbar} aria-labelledby={`chips-${kind}`} className="flex flex-wrap gap-1">
        {items.map((v, i) => {
          const fav = favorites?.has(favoriteKey(kind, v)) ?? false;
          return (
            <span key={v} className="inline-flex items-stretch overflow-hidden rounded-sm bg-nh-pill">
              <button
                type="button"
                {...roving.item(i * per)}
                onClick={() => onTagClick(kind, v)}
                className="px-2 py-1 font-mono text-[11px] font-medium tracking-wide outline-hidden hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-nh-accent"
                style={{ color }}
              >
                {v}
              </button>
              {onFavorite && (
                <button
                  type="button"
                  {...roving.item(i * per + 1)}
                  aria-label={`Favorite ${v}`} aria-pressed={fav}
                  title={fav ? "Remove from favorites" : "Add to favorites"}
                  onClick={() => onFavorite(kind, v, !fav)}
                  className={cn(
                    "grid place-items-center pr-1.5 pl-0.5 outline-hidden hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-nh-accent pointer-coarse:px-2",
                    fav ? "text-nh-accent" : "text-nh-text-3 opacity-60 hover:text-nh-accent hover:opacity-100",
                  )}
                >
                  <Star aria-hidden className={cn("size-3", fav && "fill-current")} />
                </button>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, accent }: { icon: typeof BookOpen; label: string; accent?: boolean }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-sm bg-nh-pill px-1.5 py-1">
      <Icon
        className="size-2.5"
        style={{ color: accent ? "var(--nh-accent)" : "var(--nh-text-2)" }}
        strokeWidth={1.8}
      />
      <span
        className="font-mono text-[11px] font-semibold"
        style={{ color: accent ? "var(--nh-accent)" : "var(--nh-text-1)" }}
      >
        {label}
      </span>
    </div>
  );
}

function DateCell({ label, days, fmt }: { label: string; days: number | null; fmt: (d: number | null) => string }) {
  return (
    <div className="bg-nh-surface-2 px-2.5 py-2">
      <div className="font-mono text-[9px] uppercase tracking-wider text-nh-text-3">{label}</div>
      <div className="font-mono text-[11px] text-nh-text-1 mt-0.5">{fmt(days)}</div>
    </div>
  );
}
