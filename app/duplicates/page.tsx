import { Suspense } from "react";
import type { Metadata } from "next";
import { requireUserIdOrRedirect } from "@/lib/session";
import { getDuplicateGroups, getSeriesSuggestionGroups } from "@/lib/duplicates";
import { PageFrame } from "@/components/PageFrame";
import { Duplicates } from "@/components/Duplicates";

// One work saved under two ids — usually an original and its translation —
// with a way to keep one copy; and titles that might be parts of one series,
// for the user to answer. Its own route segment, like /favorites: it ships
// none of the gallery. Linked from /account.
export const metadata: Metadata = {
  title: "duplicates and series · nhdb",
  robots: { index: false, follow: false },
};

export default function DuplicatesPage() {
  // The session read is dynamic, so it resolves inside Suspense — the frame
  // around it stays prerenderable under cacheComponents.
  return (
    <PageFrame title="duplicates and series">
      <Suspense fallback={<DuplicatesSkeleton />}>
        <DuplicatesBody />
      </Suspense>
    </PageFrame>
  );
}

async function DuplicatesBody() {
  const userId = await requireUserIdOrRedirect("/duplicates");
  const [groups, suggestions] = await Promise.all([getDuplicateGroups(userId), getSeriesSuggestionGroups(userId)]);
  return <Duplicates key={userId} initialGroups={groups} initialSuggestions={suggestions} />;
}

function DuplicatesSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-6">
      <span className="sr-only">Looking for duplicates…</span>
      <div className="h-6 w-56 rounded bg-nh-pill motion-safe:animate-pulse" />
      <div className="h-48 rounded-xl border border-nh-border bg-nh-surface motion-safe:animate-pulse" />
      <div className="h-48 rounded-xl border border-nh-border bg-nh-surface motion-safe:animate-pulse" />
    </div>
  );
}
