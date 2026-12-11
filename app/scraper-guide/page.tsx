import type { Metadata } from "next";
import { PageFrame } from "@/components/PageFrame";
import { ScraperGuide } from "@/components/ScraperGuide";

// The short version of SCRAPER.md, linked from /account → Scraper hosts. It
// used to serve the whole file as plain text: correct, but a wall of
// architecture notes for someone who only needs the five steps. The full
// reference stays one link away, on GitHub.
export const metadata: Metadata = {
  title: "scraper setup · nhdb",
  robots: { index: false, follow: false },
};

export default function ScraperGuidePage() {
  return (
    <PageFrame title="scraper setup">
      <ScraperGuide />
    </PageFrame>
  );
}
