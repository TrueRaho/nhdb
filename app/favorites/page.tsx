import { Suspense } from "react";
import type { Metadata } from "next";
import { requireUserIdOrRedirect } from "@/lib/session";
import { listFavorites } from "@/lib/favorites";
import { PageFrame } from "@/components/PageFrame";
import { Favorites } from "@/components/Favorites";

// Favourite artists, groups, parodies, characters and tags, with their pages
// on any site. Its own route segment, like /swipe: it ships none of the
// gallery, and a home-screen shortcut can open it.
export const metadata: Metadata = {
  title: "favorites · nhdb",
  robots: { index: false, follow: false },
};

export default function FavoritesPage() {
  // The session read is dynamic, so it resolves inside Suspense — the frame
  // around it stays prerenderable under cacheComponents.
  return (
    <PageFrame title="favorites">
      <Suspense fallback={<FavoritesSkeleton />}>
        <FavoritesBody />
      </Suspense>
    </PageFrame>
  );
}

async function FavoritesBody() {
  const userId = await requireUserIdOrRedirect("/favorites");
  return <Favorites key={userId} initialFavorites={await listFavorites(userId)} />;
}

function FavoritesSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-6">
      <span className="sr-only">Loading favorites…</span>
      <div className="h-6 w-40 rounded bg-nh-pill motion-safe:animate-pulse" />
      <div className="h-44 rounded-xl border border-nh-border bg-nh-surface motion-safe:animate-pulse" />
      <div className="h-14 rounded-xl border border-nh-border bg-nh-surface motion-safe:animate-pulse" />
    </div>
  );
}
