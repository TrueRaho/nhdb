import type { Metadata } from "next";
import Link from "next/link";
import { PageFrame } from "../components/PageFrame";

export const metadata: Metadata = { title: "not found · nhdb" };

// An address that names nothing here — a mistyped path, an old link. Next's
// stock page was white-on-black system text with no way back.
export default function NotFound() {
  return (
    <PageFrame title="not found">
      <div className="flex flex-col items-start gap-3">
        <p className="font-mono text-[11px] tracking-wider text-nh-text-3">404</p>
        <h2 className="font-display text-2xl font-bold tracking-tight">There is nothing at this address.</h2>
        <p className="max-w-prose text-sm leading-relaxed text-nh-text-2">
          The link may be mistyped or out of date. Your library is where it was.
        </p>
        <Link
          href="/"
          prefetch={false}
          className="mt-2 inline-flex h-10 items-center rounded-lg bg-nh-accent px-4 font-display text-[13px] font-bold text-[#0a0a0a] outline-hidden hover:bg-nh-accent/90 focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg"
        >
          Open the library
        </Link>
      </div>
    </PageFrame>
  );
}
