"use client";

import { useEffect } from "react";
import { authClient } from "@/lib/auth/client";
import { SIGN_IN_PATH } from "@/lib/auth/paths";

// Watches the browser session for an account change made in another tab.
// Its own module so AccountControls can load it after hydration: the auth SDK
// (better-auth, @neondatabase/auth, zod, nanostores) is ~96 KB gzip, and the
// gallery's first paint does not need it — the server already resolved the
// user before rendering.
export default function SessionWatch({ userId }: { userId: string }) {
  const session = authClient.useSession();
  const currentUserId = session.data?.user.id;
  useEffect(() => {
    // Better Auth broadcasts session changes across tabs. Reload on account
    // changes to discard the previous user's collection and pending UI state.
    if (session.isPending || session.error || currentUserId === userId) return;
    window.location.replace(currentUserId ? "/" : SIGN_IN_PATH);
  }, [session.isPending, session.error, currentUserId, userId]);
  return null;
}
