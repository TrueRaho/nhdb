import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Wordmark } from "./Wordmark";

// The frame of the settings-style pages (/account, /favorites): a header with
// the wordmark, the page's name and the way back to the library. A server
// component that imports nothing heavy, so a page using it ships only its own
// client components.

// Tertiary text at the app-wide 0.45 alpha measures ~4.1:1 here; 0.55 clears
// WCAG AA on every surface this page uses.
const AA_TEXT = { "--nh-text-3": "rgba(241, 241, 243, 0.55)" } as CSSProperties;

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";

export function PageFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={AA_TEXT} className="min-h-dvh bg-nh-bg text-nh-text-1">
      <header
        className="sticky top-0 z-30 border-b border-nh-border"
        style={{ background: "var(--nh-bg-blur)", backdropFilter: "blur(14px) saturate(160%)" }}
      >
        {/* Full width, like the library header, so the logo does not move
            between the two screens. */}
        <div className="flex h-14 items-center gap-3 px-4 lg:px-6">
          {/* prefetch={false}: the library route is the heavy bundle; leaving
              settings is a deliberate click, not something to pay for up front. */}
          <Link href="/" prefetch={false} aria-label="nhdb — back to the library" className={`rounded-md ${FOCUS_RING}`}>
            <Wordmark size={22} />
          </Link>
          <span aria-hidden className="font-mono text-[11px] text-nh-text-3">/</span>
          <h1 className="font-mono text-[11px] font-semibold tracking-wider text-nh-text-2 uppercase">{title}</h1>
          <span className="flex-1" />
          <Link
            href="/"
            prefetch={false}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border border-nh-border px-3 font-mono text-[11px] tracking-wide text-nh-text-2 hover:border-nh-border-strong hover:text-nh-text-1 pointer-coarse:h-10 ${FOCUS_RING}`}
          >
            <ArrowLeft className="size-3.5" /> library
          </Link>
        </div>
      </header>
      {/* Scroll margins keep a keyboard-focused control clear of the sticky
          header above and the sticky save bar below. */}
      <main className="mx-auto max-w-3xl px-4 pt-8 pb-16 [&_:is(a,button,input)]:scroll-mt-20 [&_:is(a,button,input)]:scroll-mb-24">
        {children}
      </main>
    </div>
  );
}
