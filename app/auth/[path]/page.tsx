import { Suspense } from "react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { AUTH_TITLES, authPath, PASSWORD_RESET_PARAM, safeReturnPath, VERIFY_PATH, VERIFY_SENT_PARAM } from "@/lib/auth/paths";
import { PENDING_EMAIL_COOKIE, readPendingEmail } from "@/lib/auth/pending-email";
import { AuthForm, type AuthMode } from "../AuthForm";
import { AuthShell } from "../AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";

type Props = {
  params: Promise<{ path: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { path } = await params;
  return { title: AUTH_TITLES[path] ?? "nhdb" };
}

async function AuthScreen({ params, searchParams }: Props) {
  const [{ path }, query] = await Promise.all([params, searchParams]);
  if (!["sign-in", "sign-up", "verify-email", "forgot-password"].includes(path)) notFound();
  const next = safeReturnPath(query.next);
  const user = await getSessionUser();
  if (user?.emailVerified) redirect(next);
  if (user && path !== "verify-email") redirect(authPath(VERIFY_PATH, next));
  // Without a session (Neon Auth opens none before verification) the address
  // comes from the cookie the form set at sign-up, sign-in or "forgot password".
  const pending = !user && (path === "verify-email" || path === "forgot-password")
    ? readPendingEmail((await cookies()).get(PENDING_EMAIL_COOKIE)?.value)
    : "";
  return <>
    {path === "sign-in" && ["deleted", "data-deleted"].includes(String(query.account)) && (
      <Alert className="mb-6"><AlertDescription>
        {query.account === "deleted"
          ? "Your collection and login have been deleted. You are signed out."
          : "Your collection data has been deleted and you are signed out on this device. Your login remains; contact the operator to delete it."}
      </AlertDescription></Alert>
    )}
    {path === "sign-in" && query[PASSWORD_RESET_PARAM] === "reset" && (
      <Alert className="mb-6"><AlertDescription>Your password has been changed. Sign in with the new one.</AlertDescription></Alert>
    )}
    <AuthForm
      mode={path as AuthMode} next={next} initialEmail={user?.email ?? pending} signedIn={user !== null}
      codeSent={user !== null || query[VERIFY_SENT_PARAM] === "1"}
    />
  </>;
}

/** Roughly the form's footprint, so switching tabs does not collapse the page. */
function AuthSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-7">
      <span className="sr-only">Loading…</span>
      <div className="h-10.5 rounded-xl border border-nh-border bg-nh-input" />
      <div className="flex flex-col gap-3">
        <div className="h-8 w-2/3 rounded-md bg-nh-pill motion-safe:animate-pulse" />
        <div className="h-4 w-4/5 rounded bg-nh-pill motion-safe:animate-pulse" />
      </div>
      <div className="flex flex-col gap-4">
        <div className="h-11 rounded-lg border border-nh-border bg-nh-input" />
        <div className="h-11 rounded-lg border border-nh-border bg-nh-input" />
        <div className="h-11 rounded-lg bg-nh-accent/25" />
      </div>
    </div>
  );
}

export default function AuthPage(props: Props) {
  return (
    <AuthShell>
      <Suspense fallback={<AuthSkeleton />}>
        <AuthScreen {...props} />
      </Suspense>
    </AuthShell>
  );
}
