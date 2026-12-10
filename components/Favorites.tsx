"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addFavoriteLinkAction, removeFavoriteAction } from "@/app/favorites/actions";
import {
  FAVORITE_ORDER, KIND_LABEL, filterHref, type FavoriteKind, type FavoriteView,
} from "@/lib/favorite";
import { cn } from "@/lib/utils";
import { FieldBlock, inputClass } from "./FieldBlock";

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";
const SELECT_CLASS = cn(
  "h-10 w-full rounded-lg border border-nh-border bg-nh-input px-2.5 font-mono text-base text-nh-text-1 md:text-[13px]",
  "focus-visible:border-nh-accent", FOCUS_RING,
);

/**
 * /favorites: the names the user follows, with their pages on any site.
 *
 * The list comes from the server and is replaced by what each action returns,
 * never patched locally: a pasted link may land on an existing favourite as
 * one more site, and only the server knows how it merged.
 */
export function Favorites({ initialFavorites }: { initialFavorites: FavoriteView[] }) {
  const id = useId();
  const [favorites, setFavorites] = useState(initialFavorites);
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<FavoriteKind | "auto">("auto");
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function run(action: () => ReturnType<typeof removeFavoriteAction>, done: string, after?: () => void) {
    if (pending) return;
    setPending(true);
    setError("");
    setStatus("");
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setFavorites(result.favorites);
      setStatus(done);
      after?.();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  const onAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    void run(() => addFavoriteLinkAction({ url, kind, name }), "Added.", () => {
      setUrl("");
      setName("");
      setKind("auto");
    });
  };

  const byKind = FAVORITE_ORDER
    .map((k) => ({ kind: k, items: favorites.filter((f) => f.kind === k) }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-5">
        <div>
          <h2 id={`${id}-heading`} className="flex items-baseline gap-2.5 font-display text-xl font-bold tracking-[-0.02em]">
            Favorites
            <span className="font-mono text-[10px] font-normal tracking-wider text-nh-text-3 uppercase">{favorites.length}</span>
          </h2>
          <div className="mt-1.5 flex max-w-xl flex-col gap-1 text-sm leading-relaxed text-pretty text-nh-text-2">
            <p>Artists, groups, parodies, characters and tags you follow, with their pages on the sites you read.</p>
            <p>Star one in a title&apos;s details, or paste a link to its page from any site.</p>
          </div>
        </div>

        <form onSubmit={onAdd} className="flex flex-col gap-3 rounded-xl border border-nh-border bg-nh-surface p-4">
          <FieldBlock htmlFor={`${id}-url`} label="Link to its page">
            <Input
              id={`${id}-url`} value={url} onChange={(e) => setUrl(e.target.value)}
              placeholder="https://some-gallery.net/artist/…"
              autoComplete="off" spellCheck={false} inputMode="url" disabled={pending}
              className={inputClass}
            />
          </FieldBlock>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] sm:items-end">
            <FieldBlock htmlFor={`${id}-kind`} label="Kind">
              <select
                id={`${id}-kind`} value={kind} disabled={pending}
                onChange={(e) => setKind(e.target.value as FavoriteKind | "auto")}
                className={SELECT_CLASS}
              >
                <option value="auto">from the link</option>
                {FAVORITE_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k].one}</option>)}
              </select>
            </FieldBlock>
            <FieldBlock htmlFor={`${id}-name`} label="Name · optional">
              <Input
                id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)}
                placeholder="read from the link"
                autoComplete="off" disabled={pending}
                className={inputClass}
              />
            </FieldBlock>
            <Button
              type="submit" disabled={pending || !url.trim()} focusableWhenDisabled
              className={cn(
                "h-10 shrink-0 rounded-lg bg-nh-accent px-5 font-display text-[13px] font-bold text-[#0a0a0a] hover:bg-nh-accent/90 data-disabled:opacity-40",
                FOCUS_RING,
              )}
            >
              {pending ? <><span className="nh-dot-pulse" /> Adding…</> : "Add"}
            </Button>
          </div>
        </form>

        {error && (
          <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-sm leading-snug text-destructive">
            {error}
          </p>
        )}
        <p role="status" className="sr-only">{status}</p>
      </section>

      {byKind.length === 0 ? (
        <p className="rounded-xl border border-dashed border-nh-border-strong px-4 py-8 text-center text-sm text-nh-text-3">
          No favorites yet.
        </p>
      ) : byKind.map(({ kind: k, items }) => (
        <section key={k} aria-labelledby={`${id}-${k}`} className="flex flex-col gap-3">
          <h3 id={`${id}-${k}`} className="flex items-baseline gap-2 font-display text-[15px] font-semibold">
            {KIND_LABEL[k].many}
            <span className="font-mono text-[10px] font-normal tracking-wider text-nh-text-3">{items.length}</span>
          </h3>
          <ul className="flex flex-col gap-2">
            {items.map((f) => (
              <li key={f.name} className="flex items-start gap-2 rounded-xl border border-nh-border bg-nh-surface py-2.5 pr-2 pl-4 sm:items-center">
                {/* Name, then its sites: side by side when there is room, stacked on a phone. The star stays put. */}
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-[15px] font-semibold break-words text-nh-text-1">{f.name}</div>
                    {f.titles > 0 ? (
                      <Link
                        href={filterHref(f.kind, f.name)} prefetch={false}
                        className={cn("font-mono text-[11px] text-nh-accent hover:underline", FOCUS_RING)}
                      >
                        {f.titles} {f.titles === 1 ? "title" : "titles"} in your collection
                      </Link>
                    ) : (
                      <span className="font-mono text-[11px] text-nh-text-3">not in your collection</span>
                    )}
                  </div>
                  {f.links.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {f.links.map((l) => (
                        <a
                          key={l.url} href={l.url} target="_blank" rel="noopener noreferrer"
                          aria-label={`${f.name} on ${l.site}`}
                          className={cn(
                            "inline-flex h-8 items-center gap-1 rounded-lg border border-nh-border bg-nh-input px-2.5 font-mono text-[11px] text-nh-text-2 hover:border-nh-border-strong hover:text-nh-text-1 pointer-coarse:h-10",
                            FOCUS_RING,
                          )}
                        >
                          {l.site} <ArrowUpRight aria-hidden className="size-3.5" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <Button
                  type="button" variant="ghost" size="icon" disabled={pending}
                  aria-label={`Remove ${f.name} from favorites`} title="Remove from favorites"
                  onClick={() => void run(() => removeFavoriteAction(f.kind, f.name), `Removed ${f.name}.`)}
                  className={cn("size-8 shrink-0 text-nh-accent hover:bg-nh-pill pointer-coarse:size-10", FOCUS_RING)}
                >
                  <Star className="size-4 fill-current" />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
