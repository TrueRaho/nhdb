"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authErrorMessage, readAuthFailure } from "@/lib/auth/errors";
import { cn } from "@/lib/utils";
import { FieldBlock, inputClass } from "./FieldBlock";

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";
const SUBMIT = cn(
  "h-10 shrink-0 rounded-lg bg-nh-accent px-4 font-display text-[13px] font-bold text-[#0a0a0a] hover:bg-nh-accent/90 data-disabled:opacity-40",
  FOCUS_RING,
);

// The auth SDK is loaded when a form is sent, as SignOutButton does: it is
// heavy, and most visits to /account never change either value.
async function client() {
  return (await import("@/lib/auth/client")).authClient;
}

/** Rejects with the `{ error }` a call resolved with (the SDK mostly throws). */
async function settle<T extends { error: unknown }>(call: Promise<T>): Promise<T> {
  const result = await call;
  if (result.error) throw result.error;
  return result;
}

/**
 * Name and password, through Neon Auth. The address is not editable: Neon's
 * managed auth does not support changing it (docs, "Managed Auth — limits").
 */
export function ProfileSettings({ initialName }: { initialName: string }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
      <div>
        <h2 id={`${id}-heading`} className="font-display text-xl font-bold tracking-[-0.02em]">Profile</h2>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-pretty text-nh-text-2">
          Your name is shown in the header. The email address you signed up with cannot be changed.
        </p>
      </div>
      <div className="flex flex-col divide-y divide-nh-border rounded-xl border border-nh-border bg-nh-surface">
        <NameForm initialName={initialName} />
        <PasswordForm />
      </div>
    </section>
  );
}

function NameForm({ initialName }: { initialName: string }) {
  const router = useRouter();
  const inputId = `${useId()}-name`;
  const [saved, setSaved] = useState(initialName);
  const [value, setValue] = useState(initialName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const name = value.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || name === "" || name === saved) return;
    setPending(true);
    setError("");
    setDone(false);
    try {
      await settle((await client()).updateUser({ name }));
      setSaved(name);
      setValue(name);
      setDone(true);
      // The header and the card above read the name from the session.
      router.refresh();
    } catch (failure) {
      setError(authErrorMessage(failure, "Could not save the name. Try again."));
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-2.5 p-4">
      <FieldBlock htmlFor={inputId} label="Name">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={inputId} value={value} autoComplete="name" maxLength={100} required readOnly={pending}
            onChange={(e) => { setValue(e.target.value); setDone(false); }}
            className={cn(inputClass, "font-sans")}
          />
          <Button type="submit" disabled={pending || name === "" || name === saved} focusableWhenDisabled className={SUBMIT}>
            {pending ? <><span className="nh-dot-pulse" /> Saving…</> : "Save name"}
          </Button>
        </div>
      </FieldBlock>
      <Outcome done={done} error={error}>Name saved.</Outcome>
    </form>
  );
}

function PasswordForm() {
  const id = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = String(fields.get("current-password") ?? "");
    const newPassword = String(fields.get("new-password") ?? "");
    if (newPassword === currentPassword) {
      setError("The new password is the same as the current one.");
      return;
    }
    setPending(true);
    setError("");
    setDone(false);
    try {
      await settle((await client()).changePassword({
        currentPassword, newPassword, revokeOtherSessions: fields.get("sign-out-others") === "on",
      }));
      form.reset();
      setDone(true);
    } catch (failure) {
      // Better Auth answers a wrong current password with INVALID_PASSWORD,
      // which the SDK files as invalid credentials.
      setError(readAuthFailure(failure)?.code === "invalid_credentials"
        ? "The current password is wrong."
        : authErrorMessage(failure, "Could not change the password. Try again."));
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldBlock htmlFor={`${id}-current`} label="Current password">
          <Input
            id={`${id}-current`} name="current-password" type="password" autoComplete="current-password"
            required readOnly={pending} className={inputClass}
          />
        </FieldBlock>
        <FieldBlock htmlFor={`${id}-new`} label="New password" hint="At least 8 characters.">
          <Input
            id={`${id}-new`} name="new-password" type="password" autoComplete="new-password"
            required minLength={8} maxLength={128} readOnly={pending} aria-describedby={`${id}-new-hint`}
            className={inputClass}
          />
        </FieldBlock>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="inline-flex items-center gap-2 text-sm text-nh-text-2">
          <input type="checkbox" name="sign-out-others" defaultChecked className="size-4 accent-nh-accent" />
          Sign out on my other devices
        </label>
        <Button type="submit" disabled={pending} focusableWhenDisabled className={SUBMIT}>
          {pending ? <><span className="nh-dot-pulse" /> Changing…</> : "Change password"}
        </Button>
      </div>
      <Outcome done={done} error={error}>Password changed.</Outcome>
    </form>
  );
}

function Outcome({ done, error, children }: { done: boolean; error: string; children: ReactNode }) {
  return (
    <>
      {/* Always mounted, so screen readers hear the message when it appears. */}
      <p role="status" className={cn("font-mono text-[10px] tracking-wider text-[#5ac878] uppercase", !done && "sr-only")}>
        {done ? (
          <span className="inline-flex items-center gap-1">
            <Check aria-hidden className="size-3.5" strokeWidth={2.6} /> {children}
          </span>
        ) : null}
      </p>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-sm leading-snug text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
