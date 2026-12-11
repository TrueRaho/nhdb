"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { AccountAvatar, accountName } from "./AccountAvatar";
import { SignOutButton } from "./SignOutButton";

// The auth SDK stays out of the gallery's initial JS: the cross-tab session
// watch loads after hydration, and SignOutButton imports the client on click.
const SessionWatch = dynamic(() => import("./SessionWatch"), { ssr: false });

export function AccountControls({ userId, email, name }: { userId: string; email: string; name: string }) {
  const displayName = accountName(email, name);

  // Below 900px — the phone layout (NhdbApp's useViewport) — the band is
  // hidden: it cost a row above a header that already scrolls away, and the
  // header carries the avatar instead (sign-out is on /account). Hidden, not
  // unmounted, so the session watch keeps running.
  return (
    <div className="hidden items-center justify-end gap-2 border-b border-nh-border bg-nh-bg px-4 py-1.5 min-[900px]:flex lg:px-6">
      {/* prefetch={false}: /account is a rarely-visited settings screen, and
          prefetching it would pull its chunk into every library page load. */}
      <Link
        href="/account"
        prefetch={false}
        title={email}
        className="group inline-flex min-w-0 items-center gap-2 rounded-lg py-1 pr-2 pl-1 outline-hidden hover:bg-nh-pill focus-visible:ring-2 focus-visible:ring-nh-accent"
      >
        <AccountAvatar email={email} name={name} />
        <span className="truncate font-display text-[12px] font-semibold text-nh-text-2 group-hover:text-nh-text-1">{displayName}</span>
        <span className="sr-only">— account settings</span>
      </Link>
      <SignOutButton />
      <SessionWatch userId={userId} />
    </div>
  );
}
