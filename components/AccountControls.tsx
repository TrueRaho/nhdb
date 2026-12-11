"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { identityPalette, seedFromString } from "@/lib/cover-art";
import { SignOutButton } from "./SignOutButton";

// The auth SDK stays out of the gallery's initial JS: the cross-tab session
// watch loads after hydration, and SignOutButton imports the client on click.
const SessionWatch = dynamic(() => import("./SessionWatch"), { ssr: false });

export function AccountControls({ userId, email, name }: { userId: string; email: string; name: string }) {
  // Same colour and initial as the avatar on /account, so the chip reads as "you".
  const [a, b] = identityPalette(seedFromString(email));
  const displayName = name || email.split("@")[0] || "you";

  return (
    <div className="flex items-center justify-end gap-2 border-b border-nh-border bg-nh-bg px-4 py-1.5 lg:px-6">
      {/* prefetch={false}: /account is a rarely-visited settings screen, and
          prefetching it would pull its chunk into every library page load. */}
      <Link
        href="/account"
        prefetch={false}
        title={email}
        className="group inline-flex min-w-0 items-center gap-2 rounded-lg py-1 pr-2 pl-1 outline-hidden hover:bg-nh-pill focus-visible:ring-2 focus-visible:ring-nh-accent"
      >
        <span
          aria-hidden
          className="grid size-6 shrink-0 place-items-center rounded-md font-display text-[11px] font-bold text-white uppercase"
          style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
        >
          {/* Array.from splits by code point, so an emoji initial stays whole. */}
          {Array.from(displayName)[0] ?? "?"}
        </span>
        <span className="truncate font-display text-[12px] font-semibold text-nh-text-2 group-hover:text-nh-text-1">{displayName}</span>
        <span className="sr-only">— account settings</span>
      </Link>
      <SignOutButton />
      <SessionWatch userId={userId} />
    </div>
  );
}
