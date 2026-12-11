"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BarChart3, ChevronDown, ChevronRight, Layers, LayoutGrid, Plus, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { EAGER_COVERS, GalleryCard, QueryFailed, resultCount, type WidenedBy } from "./Gallery";
import { EmptyResults } from "./EmptyResults";
import { StatsView } from "./Stats";
import { DetailModal } from "./DetailModal";
import { AddModal } from "./AddModal";
import { ScrapeBadge } from "./ScrapeBadge";
import { RelatedTags } from "./RelatedTags";
import { GhostTagsToggle } from "./GhostTags";
import { ON_OFF, Segmented, SegmentedToggle } from "./Primitives";
import { parodyLabel, type Item } from "../lib/data";
import type { FavoriteKind } from "../lib/favorite";
import type { SortField, MatchMode } from "../lib/titles";
import { READ_OPTIONS, SORT_DIRECTIONS, SORT_FIELDS, MatchToggle, OptionSortToggle, sortOptions, defaultFilters, type Filters, type Dataset, type MatchCategory, type OptionSort } from "./HeaderFilter";

export function NhdbDesktop({
  items, total, titleTotal, totalEver, dataset, activeFilterCount,
  search, setSearch, filters, setFilters,
  detailItem, setDetailItem, addOpen, setAddOpen,
  view, setView, onTagClick, onCardTagClick, onArtistClick, activeTags, onChipClick, onDelete, onRead, onAlterName, onRefresh,
  onSeriesChange, favorites, onFavorite,
  recentAdds, density, onAddItems, loading, onLoadMore, queryError, onRetryQuery,
  baseTotal, widened, hasScraperHost, onClear,
}: {
  items: Item[]; total: number; totalEver: number; dataset: Dataset;
  /** Titles matching when series are folded: `total` then counts cards. */
  titleTotal?: number;
  activeFilterCount: number;
  search: string; setSearch: (s: string) => void;
  filters: Filters; setFilters: React.Dispatch<React.SetStateAction<Filters>>;
  detailItem: Item | null; setDetailItem: (i: Item | null) => void;
  addOpen: boolean; setAddOpen: (b: boolean) => void;
  view: "gallery" | "stats"; setView: (v: "gallery" | "stats") => void;
  /** A tag in the analysis: adds it to the filter. */
  onTagClick: (t: string) => void;
  /** A tag chip on a card: adds it, or takes it out when it is in `activeTags`. */
  onCardTagClick: (t: string) => void;
  onArtistClick: (name: string) => void;
  activeTags: ReadonlySet<string>;
  onChipClick: (group: string, val: string) => void;
  onDelete: () => void;
  onRead: () => Promise<void>;
  onAlterName: (value: string) => Promise<void>;
  onRefresh: () => Promise<Item | null>;
  onSeriesChange: () => void;
  favorites: ReadonlySet<string>;
  onFavorite: (kind: FavoriteKind, name: string, on: boolean) => Promise<void>;
  recentAdds: Item[]; density: "comfortable" | "compact";
  onAddItems: (items: Item[]) => void;
  loading: boolean; onLoadMore: () => void;
  queryError?: boolean;
  onRetryQuery: () => void;
  baseTotal: number | undefined;
  widened: ReadonlyMap<number, WidenedBy>;
  hasScraperHost: boolean;
  onClear: () => void;
}) {
  return (
    <div className="w-full min-h-screen flex flex-col bg-nh-bg text-nh-text-1">
      <DesktopHeader search={search} setSearch={setSearch} onAdd={() => setAddOpen(true)} view={view} setView={setView} />

      <div className="flex flex-1 min-h-0">
        {/* The analysis covers the whole collection; the filters do not apply to it. */}
        {view === "gallery" && (
          <DesktopSidebar
            filters={filters} setFilters={setFilters}
            dataset={dataset} activeFilterCount={activeFilterCount}
            matchingCount={titleTotal ?? total} totalCount={totalEver}
          />
        )}
        <div
          role="tabpanel" id="nhdb-view" aria-labelledby={`nhdb-view-tab-${view}`}
          className="flex-1 overflow-auto px-7 pt-5 pb-16 min-w-0"
        >
          {view === "gallery" && (
            <DesktopGallery items={items} total={total} titleTotal={titleTotal} totalCount={totalEver}
              filters={filters} onOpen={setDetailItem} onTagClick={onCardTagClick}
              onArtistClick={onArtistClick} activeTags={activeTags}
              density={density} loading={loading} onLoadMore={onLoadMore}
              queryError={queryError} onRetryQuery={onRetryQuery} baseTotal={baseTotal} widened={widened}
              empty={<EmptyResults libraryEmpty={totalEver === 0} hasScraperHost={hasScraperHost} onAdd={() => setAddOpen(true)} onClear={onClear} />} />
          )}
          {view === "stats" && <StatsView dataset={dataset} onTagClick={onTagClick} />}
        </div>
      </div>

      <Dialog open={!!detailItem} onOpenChange={(o: boolean) => { if (!o) setDetailItem(null); }}>
        <DialogContent
          showCloseButton={false}
          // flex (not the default grid): a grid auto track sizes to the content's
          // max-content width and overflows the fixed-width popup, clipping edges
          className="flex flex-col bg-nh-surface border-nh-border p-0 max-w-none w-230 sm:max-w-230 h-[88vh] max-h-[88vh] rounded-2xl overflow-hidden gap-0"
        >
          <DialogTitle className="sr-only">Title detail</DialogTitle>
          <DialogDescription className="sr-only">Detailed information about the selected title.</DialogDescription>
          {detailItem && (
            <DetailModal
              item={detailItem}
              onClose={() => setDetailItem(null)}
              onTagClick={onChipClick}
              onDelete={onDelete}
              onRead={onRead}
              onOpen={setDetailItem}
              onAlterName={onAlterName}
              onRefresh={onRefresh}
              onSeriesChange={onSeriesChange}
              favorites={favorites}
              onFavorite={onFavorite}
              embedded
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={(o: boolean) => { if (!o) setAddOpen(false); }}>
        <DialogContent
          showCloseButton={false}
          className="flex flex-col bg-nh-surface border-nh-border p-0 max-w-none w-155 sm:max-w-155 h-[80vh] max-h-[80vh] rounded-2xl overflow-hidden gap-0"
        >
          <DialogTitle className="sr-only">Add titles</DialogTitle>
          <DialogDescription className="sr-only">Add new titles to your collection.</DialogDescription>
          <AddModal open onClose={() => setAddOpen(false)} recentAdds={recentAdds} embedded onAdd={onAddItems} hasScraperHost={hasScraperHost} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

const VIEW_TABS = [
  { id: "gallery" as const, label: "library", icon: LayoutGrid },
  { id: "stats" as const, label: "analysis", icon: BarChart3 },
];

// The sidebar is too narrow for the mobile sheet's second line.
const READ_LABELS = READ_OPTIONS.map(({ id, label }) => ({ id, label }));
const SORT_DIRECTION_LABELS = SORT_DIRECTIONS.map(({ id, label }) => ({ id, label }));

function DesktopHeader({ search, setSearch, onAdd, view, setView }: {
  search: string; setSearch: (s: string) => void; onAdd: () => void;
  view: "gallery" | "stats"; setView: (v: "gallery" | "stats") => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="h-14 shrink-0 flex items-center gap-4 px-6 border-b border-nh-border sticky top-0 z-30"
      style={{
        background: "var(--nh-bg-blur)",
        backdropFilter: "blur(14px) saturate(160%)",
      }}
    >
      <div
        className="font-display font-extrabold text-nh-text-1 flex items-center gap-1"
        style={{ fontSize: 22, letterSpacing: "-0.04em" }}
      >
        <span>nh</span>
        <span className="text-nh-accent">db</span>
      </div>

      <Segmented
        label="View" kind="tab" tone="soft" size="tab" bare className="ml-4" controls="nhdb-view"
        value={view}
        options={VIEW_TABS}
        onChange={setView}
      />

      <div className="flex-1" />

      <div className="relative w-90">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-nh-text-3 pointer-events-none" />
        <Input
          ref={searchRef}
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => { if (e.key === "Escape") setSearch(""); }}
          aria-label="Search the library"
          aria-keyshortcuts="Meta+K Control+K"
          placeholder="search title, artist, tag, link…"
          className="h-8.5 rounded-lg bg-nh-input border-nh-border pl-8 pr-12 font-mono text-xs tracking-wide text-nh-text-1 placeholder:text-nh-text-3 [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd aria-hidden className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[9.5px] text-nh-text-3 px-1.5 py-0.5 rounded-sm bg-nh-pill border border-nh-border">⌘K</kbd>
      </div>

      {/* Favourite artists, tags… with their pages on any site (/favorites). */}
      <Link
        href="/favorites"
        prefetch={false}
        className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-nh-border bg-nh-input px-3 font-display text-xs font-bold text-nh-text-2 hover:text-nh-text-1"
        style={{ letterSpacing: "-0.01em" }}
      >
        <Star className="size-3.5" />
        favorites
      </Link>

      {/* The swipe deck (/swipe): the titles still without a name, one cover at a time. */}
      <Link
        href="/swipe"
        className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-nh-border bg-nh-input px-3 font-display text-xs font-bold text-nh-text-2 hover:text-nh-text-1"
        style={{ letterSpacing: "-0.01em" }}
      >
        <Layers className="size-3.5" />
        swipe
      </Link>

      <div className="relative">
        <Button
          onClick={onAdd}
          className="h-8.5 px-3.5 rounded-lg bg-nh-accent text-[#0a0a0a] gap-1.5 font-display font-bold text-xs hover:bg-nh-accent/90"
          style={{ letterSpacing: "-0.01em" }}
        >
          <Plus className="size-3.5" strokeWidth={2.4} />
          add titles
        </Button>
        <ScrapeBadge />
      </div>
    </div>
  );
}

/** "status", or what the status settings narrow or change: "status · unread · every part". */
function statusTitle(filters: Filters): string {
  const set = [
    filters.read !== "all" ? filters.read : null,
    filters.noAlter ? "no alter" : null,
    filters.groupSeries ? null : "every part",
  ].filter(Boolean);
  return set.length ? `status · ${set.join(" · ")}` : "status";
}

function DesktopSidebar({ filters, setFilters, dataset, activeFilterCount, matchingCount, totalCount }: {
  filters: Filters; setFilters: React.Dispatch<React.SetStateAction<Filters>>;
  dataset: Dataset; activeFilterCount: number; matchingCount: number; totalCount: number;
}) {
  const [openSection, setOpenSection] = useState<Record<string, boolean>>({
    sort: true, status: true, tags: true, artists: false, groups: false, characters: false, parodies: false, pages: true,
  });
  const tog = (k: string) => setOpenSection(s => ({ ...s, [k]: !s[k] }));

  const toggle = (key: keyof Filters, val: string) => {
    setFilters(f => {
      const list = f[key] as string[];
      return { ...f, [key]: list.includes(val) ? list.filter(x => x !== val) : [...list, val] } as Filters;
    });
  };

  const setMode = (key: MatchCategory, m: MatchMode) =>
    setFilters(f => ({ ...f, matchModes: { ...f.matchModes, [key]: m } }));

  const clearAll = () => setFilters(defaultFilters(dataset.pageMin, dataset.pageMax));

  return (
    <div className="w-70 shrink-0 border-r border-nh-border overflow-auto pt-4 pb-16 bg-nh-surface">
      <div className="px-4 pb-3.5 flex items-baseline gap-1.5">
        <span
          className="font-display font-extrabold text-nh-accent leading-none"
          style={{ fontSize: 22, letterSpacing: "-0.02em" }}
        >
          {matchingCount}
        </span>
        <span className="font-mono text-[10px] text-nh-text-3">/ {totalCount} titles</span>
        <div className="flex-1" />
        {activeFilterCount > 0 && (
          <Button
            variant="ghost"
            onClick={clearAll}
            className="h-auto p-0 font-mono text-[9.5px] uppercase tracking-wider text-nh-text-3 hover:bg-transparent"
          >
            clear ×{activeFilterCount}
          </Button>
        )}
      </div>

      <SidebarGroup title="sort" open={openSection.sort} onToggle={() => tog("sort")}>
        <SortControl filters={filters} setFilters={setFilters} />
      </SidebarGroup>

      <SidebarGroup title={statusTitle(filters)} open={openSection.status} onToggle={() => tog("status")}>
        <Segmented
          label="Read status" fullWidth
          value={filters.read}
          options={READ_LABELS}
          onChange={(read) => setFilters(f => ({ ...f, read }))}
        />
        {/* An on/off setting, drawn as the sidebar's other on/off switches
            rather than as a full-width bar that looked like a selected segment. */}
        <div className="mt-2 flex items-center gap-1.5">
          <span className="font-mono text-[9px] uppercase tracking-wider text-nh-text-3">no custom name</span>
          <SegmentedToggle
            label="Only titles without a custom name" value={filters.noAlter} options={ON_OFF}
            onChange={(noAlter) => setFilters(f => ({ ...f, noAlter }))}
          />
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <span className="font-mono text-[9px] uppercase tracking-wider text-nh-text-3">series as one card</span>
          <SegmentedToggle
            label="Show each series as one card" value={filters.groupSeries} options={ON_OFF}
            onChange={(groupSeries) => setFilters(f => ({ ...f, groupSeries }))}
          />
        </div>
      </SidebarGroup>

      <SidebarGroup title={counted("tags", filters.tags.length)} open={openSection.tags} onToggle={() => tog("tags")}>
        <SidebarMulti noun="tags" options={dataset.allTags} counts={dataset.tagCounts} selected={filters.tags} onToggle={v => toggle("tags", v)} placeholder="search tags…" defaultLimit={10} mode={filters.matchModes.tags} onModeChange={m => setMode("tags", m)}
          related={<>
            <RelatedTags filters={filters} setFilters={setFilters} />
            <GhostTagsToggle filters={filters} setFilters={setFilters} />
          </>} />
      </SidebarGroup>

      <SidebarGroup title={counted("artists", filters.artists.length)} open={openSection.artists} onToggle={() => tog("artists")}>
        <SidebarMulti noun="artists" options={dataset.allArtists} counts={dataset.artistCounts} selected={filters.artists} onToggle={v => toggle("artists", v)} placeholder="search artists…" defaultLimit={8} mode={filters.matchModes.artists} onModeChange={m => setMode("artists", m)} />
      </SidebarGroup>

      <SidebarGroup title={counted("groups", filters.groups.length)} open={openSection.groups} onToggle={() => tog("groups")}>
        <SidebarMulti noun="groups" options={dataset.allGroups} counts={dataset.groupCounts} selected={filters.groups} onToggle={v => toggle("groups", v)} placeholder="search groups…" defaultLimit={8} mode={filters.matchModes.groups} onModeChange={m => setMode("groups", m)} />
      </SidebarGroup>

      <SidebarGroup title={counted("characters", filters.characters.length)} open={openSection.characters} onToggle={() => tog("characters")}>
        <SidebarMulti noun="characters" options={dataset.allCharacters} counts={dataset.charCounts} selected={filters.characters} onToggle={v => toggle("characters", v)} placeholder="search characters…" defaultLimit={8} mode={filters.matchModes.characters} onModeChange={m => setMode("characters", m)} />
      </SidebarGroup>

      <SidebarGroup title={counted("parodies", filters.parodies.length)} open={openSection.parodies} onToggle={() => tog("parodies")}>
        <SidebarMulti noun="parodies" options={dataset.allParodies} counts={dataset.parodyCounts} selected={filters.parodies} onToggle={v => toggle("parodies", v)} placeholder="search parodies…" defaultLimit={8} mode={filters.matchModes.parodies} onModeChange={m => setMode("parodies", m)} labelOf={parodyLabel} />
      </SidebarGroup>

      <SidebarGroup title="pages" open={openSection.pages} onToggle={() => tog("pages")}>
        <div className="py-1">
          <div className="flex items-baseline gap-1.5 mb-2">
            <span
              className="font-display font-bold text-nh-accent text-[18px]"
              style={{ letterSpacing: "-0.02em" }}
            >
              {filters.pageMin}
            </span>
            <span className="font-mono text-[9px] text-nh-text-3">—</span>
            <span
              className="font-display font-bold text-nh-accent text-[18px]"
              style={{ letterSpacing: "-0.02em" }}
            >
              {filters.pageMax}
            </span>
            <span className="font-mono text-[9px] text-nh-text-3">pages</span>
          </div>
          <Slider
            min={dataset.pageMin}
            max={dataset.pageMax || 1}
            value={[filters.pageMin, filters.pageMax]}
            onValueChange={(v: number | readonly number[]) => {
              const arr = Array.isArray(v) ? v : [v as number, v as number];
              setFilters(f => ({ ...f, pageMin: arr[0], pageMax: arr[1] }));
            }}
          />
        </div>
      </SidebarGroup>
    </div>
  );
}

/** "tags · 2" with a selection, plain "tags" without: "tags · 0" read like an empty list. */
function counted(name: string, selected: number): string {
  return selected > 0 ? `${name} · ${selected}` : name;
}

function SidebarGroup({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className="border-t border-nh-border">
      <Collapsible open={open} onOpenChange={onToggle}>
        <CollapsibleTrigger
          render={
            <button className="w-full text-left px-4 py-2.5 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-nh-text-2 cursor-pointer">
              {open ? (
                <ChevronDown className="size-3 text-nh-text-3" />
              ) : (
                <ChevronRight className="size-3 text-nh-text-3" />
              )}
              <span className="flex-1">{title}</span>
            </button>
          }
        />
        <CollapsibleContent className="px-4 pb-3.5">
          {children}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function SidebarMulti({ noun, options, counts, selected, onToggle, placeholder, defaultLimit, mode, onModeChange, related, labelOf }: {
  /** What the list holds, for the accessible names of its sort/match controls. */
  noun: string;
  options: string[]; counts: Record<string, number>; selected: string[];
  onToggle: (v: string) => void; placeholder: string; defaultLimit: number;
  mode?: MatchMode; onModeChange?: (m: MatchMode) => void;
  /** Extra control above the option list — the tag section's related-tag
   *  expansion. Only tags pass one. */
  related?: React.ReactNode;
  /** How an option reads, when that is not its stored name ("original"). */
  labelOf?: (v: string) => string;
}) {
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [optSort, setOptSort] = useState<OptionSort>("count-desc");
  const sorted = useMemo(
    () => sortOptions(options, counts, optSort),
    [options, counts, optSort]
  );
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return q ? sorted.filter(o => (labelOf ? labelOf(o) : o).toLowerCase().includes(q)) : sorted;
  }, [sorted, search, labelOf]);
  const visible = showAll ? filtered : filtered.slice(0, defaultLimit);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3 text-nh-text-3 pointer-events-none" />
        <Input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={placeholder}
          className="h-7 rounded-md bg-nh-input border-nh-border pl-6 font-mono text-[11px] text-nh-text-1"
        />
      </div>
      <div className="flex items-center gap-1.5">
        <span className="font-mono text-[9px] uppercase tracking-wider text-nh-text-3">sort</span>
        <OptionSortToggle value={optSort} onChange={setOptSort} noun={noun} />
      </div>
      {mode && onModeChange && selected.length >= 2 && (
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[9px] uppercase tracking-wider text-nh-text-3">match</span>
          <MatchToggle mode={mode} onChange={onModeChange} noun={noun} />
        </div>
      )}
      {related}
      <div className="flex flex-col gap-px">
        {visible.map(o => {
          const sel = selected.includes(o);
          return (
            <button
              key={o}
              onClick={() => onToggle(o)}
              className="flex items-center gap-1.5 px-1 py-1 text-left rounded-sm"
              style={{ background: sel ? "var(--nh-accent-soft)" : "transparent" }}
            >
              {/* Presentational only: the row button owns the click. A handler
                  here would fire AND bubble to the row — two toggles, net no-op
                  when clicking exactly on the checkbox. */}
              <Checkbox
                checked={sel}
                tabIndex={-1}
                className="size-3 rounded-xs shrink-0 pointer-events-none"
              />
              <span
                className="flex-1 min-w-0 font-mono text-[11px] truncate"
                style={{ color: sel ? "var(--nh-accent)" : "var(--nh-text-1)" }}
              >
                {labelOf ? labelOf(o) : o}
              </span>
              <span className="font-mono text-[9.5px] text-nh-text-3">{counts?.[o] ?? 0}</span>
            </button>
          );
        })}
      </div>
      {filtered.length > defaultLimit && (
        <Button
          variant="ghost"
          onClick={() => setShowAll(s => !s)}
          className="h-auto p-0 self-start font-mono text-[10px] uppercase tracking-wider text-nh-accent hover:bg-transparent"
        >
          {showAll ? `show top ${defaultLimit}` : `show all ${filtered.length}`}
        </Button>
      )}
    </div>
  );
}

function SortControl({ filters, setFilters }: { filters: Filters; setFilters: React.Dispatch<React.SetStateAction<Filters>> }) {
  const fields = SORT_FIELDS;
  const isRandom = filters.sortField === "random";
  return (
    <div className="flex flex-col gap-2">
      <Select value={filters.sortField} onValueChange={(v) => v && setFilters(f => ({ ...f, sortField: v as SortField }))}>
        <SelectTrigger className="h-7.5 w-full rounded-md bg-nh-input border-nh-border font-mono text-[11px] text-nh-text-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="bg-nh-surface-2 border-nh-border">
          {fields.map(f => (
            <SelectItem key={f.id} value={f.id} className="font-mono text-[11px] text-nh-text-1">
              {f.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Segmented
        label="Sort direction" fullWidth
        // Random order has no direction, so the choice is shown but inert.
        disabled={isRandom}
        value={filters.sortDir}
        options={SORT_DIRECTION_LABELS}
        onChange={(sortDir) => setFilters(f => ({ ...f, sortDir }))}
      />
    </div>
  );
}

function DesktopGallery({
  items, total, titleTotal, totalCount, filters, onOpen, onTagClick, onArtistClick, activeTags, density, loading, onLoadMore,
  queryError, onRetryQuery, baseTotal, widened, empty,
}: {
  items: Item[]; total: number; titleTotal?: number; totalCount: number; filters: Filters;
  onOpen: (i: Item) => void; onTagClick: (t: string) => void;
  onArtistClick: (name: string) => void; activeTags: ReadonlySet<string>;
  density: "comfortable" | "compact";
  loading: boolean; onLoadMore: () => void;
  queryError?: boolean; onRetryQuery: () => void;
  baseTotal: number | undefined;
  widened: ReadonlyMap<number, WidenedBy>;
  empty: React.ReactNode;
}) {
  const cols = density === "compact" ? "grid-cols-6" : "grid-cols-5";
  return (
    <>
      <div className="flex items-baseline gap-3 mb-4">
        <h1
          className="m-0 font-display font-extrabold text-nh-text-1"
          style={{ fontSize: 26, letterSpacing: "-0.03em" }}
        >
          library
        </h1>
        <span className="font-mono text-[11px] tracking-wide text-nh-text-3">
          {resultCount(total, totalCount, baseTotal, titleTotal)} · sort {filters.sortField.replace(/-/g, " ")} · {filters.sortDir}
        </span>
      </div>
      {queryError && <QueryFailed onRetry={onRetryQuery} loading={loading} className="mb-3" />}
      <div className={`grid ${cols} gap-3.5`}>
        {items.map((item, i) => (
          <GalleryCard
            key={item.hashtag} item={item} onOpen={onOpen} onTagClick={onTagClick} onArtistClick={onArtistClick}
            density="comfortable" widenedBy={widened.get(item.hashtag)} activeTags={activeTags}
            eager={i < 2 ? "high" : i < EAGER_COVERS + 4}
          />
        ))}
      </div>
      {items.length < total && (
        <div className="flex justify-center mt-6">
          <button
            onClick={onLoadMore}
            disabled={loading}
            className="px-4 py-2 rounded-lg bg-nh-pill font-mono text-[11px] text-nh-text-2 disabled:opacity-60"
          >
            {loading ? "loading…" : `load more (${total - items.length})`}
          </button>
        </div>
      )}
      {items.length === 0 && !loading && empty}
    </>
  );
}
