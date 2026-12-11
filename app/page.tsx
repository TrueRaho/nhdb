import { Suspense } from "react";
import { requireUserIdOrRedirect, getSessionUser } from "../lib/session";
import { AccountControls } from "../components/AccountControls";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Analytics } from "@vercel/analytics/next";
import NhdbApp from "../components/NhdbApp";
import { queryTitles, getDataset } from "../lib/titles";
import { getFavoriteKeys } from "../lib/favorites";
import { hasScraperHost } from "../lib/scraper-endpoints";
import { galleryItems } from "../lib/mappers";

const PAGE_SIZE = 60;

async function CollectionLoader() {
  const userId = await requireUserIdOrRedirect();
  const user = await getSessionUser();
  const [query, dataset, favoriteKeys, scraperReady] = await Promise.all([
    queryTitles(userId, { limit: PAGE_SIZE, offset: 0, sortField: "added-at", sortDir: "desc", groupSeries: true }),
    getDataset(userId),
    getFavoriteKeys(userId),
    hasScraperHost(userId),
  ]);
  const items = galleryItems(query.items, query.series);
  return (
    <>
    <AccountControls userId={userId} email={user?.email ?? ""} name={user?.name ?? ""} />
    <NhdbApp
      key={userId}
      userId={userId}
      initialItems={items}
      initialTotal={query.total}
      initialTitleTotal={query.titles}
      dataset={dataset}
      pageSize={PAGE_SIZE}
      favoriteKeys={favoriteKeys}
      hasScraperHost={scraperReady}
      account={{ email: user?.email ?? "", name: user?.name ?? "" }}
    />
    </>
  );
}

export default function Home() {
  return (
    <>
      <Suspense>
        <CollectionLoader />
      </Suspense>
      {/* Mounted here rather than in the root layout so /add/<id> — the
          share-sheet screen, whose whole point is opening instantly — ships
          neither script. */}
      <SpeedInsights />
      <Analytics />
    </>
  );
}
