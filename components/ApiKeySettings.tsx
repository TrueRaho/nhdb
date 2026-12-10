"use client";

import { useId, useState, type FormEvent } from "react";
import { Check, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveApiKeyAction } from "@/app/account/actions";
import { API_KEY_SETTINGS_URL } from "@/lib/api-key";
import { cn } from "@/lib/utils";
import { FieldBlock, inputClass } from "./ScraperSettings";

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";
const GHOST = cn("font-mono text-[11px] text-nh-text-2 hover:bg-nh-pill hover:text-nh-text-1", FOCUS_RING);

/**
 * The user's key for nhentai's official API.
 *
 * Like a scraper secret, the key never comes back to the browser: the form
 * knows only whether one is saved, and replacing it means pasting a new one.
 * It saves on its own, apart from the host list: one value, nothing to order.
 */
export function ApiKeySettings({ initialHasKey, secretStorageReady }: {
  initialHasKey: boolean;
  secretStorageReady: boolean;
}) {
  const id = useId();
  const inputId = `${id}-key`;
  const replaceId = `${id}-replace`;
  const [hasKey, setHasKey] = useState(initialHasKey);
  // Replacing a saved key: the input shows, with a way back.
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<"" | "saved" | "removed">("");

  const showInput = !hasKey || editing;
  // After the control in focus disappears, put focus on its replacement.
  const focusSoon = (target: string) => requestAnimationFrame(() => document.getElementById(target)?.focus());

  async function submit(next: string) {
    if (pending) return;
    setPending(true);
    setError("");
    setDone("");
    try {
      const result = await saveApiKeyAction(next);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setHasKey(result.hasKey);
      setEditing(false);
      setValue("");
      setDone(result.hasKey ? "saved" : "removed");
      focusSoon(result.hasKey ? replaceId : inputId);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) void submit(value);
  };

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
      <div>
        <h2 id={`${id}-heading`} className="flex items-baseline gap-2.5 font-display text-xl font-bold tracking-[-0.02em]">
          nhentai API key
          <span className="font-mono text-[10px] font-normal tracking-wider text-nh-text-3 uppercase">optional</span>
        </h2>
        <div className="mt-1.5 flex max-w-xl flex-col gap-1 text-sm leading-relaxed text-pretty text-nh-text-2">
          <p>Your scraper reads nhentai titles through nhentai&apos;s official API. Without a key nhentai allows it 20 titles a minute, with one 45.</p>
          <p>
            Create a key in your{" "}
            <a href={API_KEY_SETTINGS_URL} target="_blank" rel="noopener noreferrer" className={`text-nh-accent underline ${FOCUS_RING}`}>
              nhentai account settings
            </a>{" "}
            and paste it here. It is stored encrypted and never shown again. It goes only to your own scraper hosts, with
            nhentai titles, and they send it only to nhentai&apos;s API.
          </p>
          <p>With no key saved here, a host uses its own <code>NHENTAI_API_KEY</code>, if it has one.</p>
        </div>
      </div>

      {!secretStorageReady && (
        <p className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-sm leading-snug text-destructive">
          Secret storage is not configured on this deployment (<code className="font-mono">SCRAPER_CRED_KEY</code> is
          missing), so a key cannot be saved here.
        </p>
      )}

      <div className="rounded-xl border border-nh-border bg-nh-surface p-4">
        {showInput ? (
          <form onSubmit={onSubmit}>
            <FieldBlock htmlFor={inputId} label="API key">
              {/* Stacked on phones, so the buttons do not squeeze the field. */}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id={inputId}
                  type="password"
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    setDone("");
                  }}
                  placeholder="paste your key"
                  autoComplete="new-password" spellCheck={false}
                  // Only mounts for a saved key after "Replace" was pressed.
                  autoFocus={editing}
                  disabled={pending || !secretStorageReady}
                  className={inputClass}
                />
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="submit"
                    disabled={pending || !value.trim() || !secretStorageReady} focusableWhenDisabled
                    className={cn(
                      "h-10 shrink-0 rounded-lg bg-nh-accent px-4 font-display text-[13px] font-bold text-[#0a0a0a] hover:bg-nh-accent/90 data-disabled:opacity-40",
                      FOCUS_RING,
                    )}
                  >
                    {pending ? <><span className="nh-dot-pulse" /> Saving…</> : "Save key"}
                  </Button>
                  {hasKey && (
                    <Button
                      type="button" variant="ghost" disabled={pending}
                      onClick={() => {
                        setEditing(false);
                        setValue("");
                        setError("");
                        focusSoon(replaceId);
                      }}
                      className={cn("h-10 shrink-0", GHOST)}
                    >
                      Keep saved
                    </Button>
                  )}
                </div>
              </div>
            </FieldBlock>
          </form>
        ) : (
          <FieldBlock label="API key">
            <div className="flex h-10 items-center gap-2 rounded-lg border border-nh-border bg-nh-input pr-1 pl-3">
              <KeyRound aria-hidden className="size-3.5 shrink-0 text-nh-accent" />
              <span aria-hidden className="font-mono text-[13px] tracking-[0.2em] text-nh-text-2">••••••••</span>
              <span className="min-w-0 truncate font-mono text-[9.5px] tracking-wider text-nh-text-3 uppercase">
                saved · encrypted
              </span>
              <span className="flex-1" />
              <Button
                id={replaceId}
                type="button" variant="ghost" size="sm" disabled={pending || !secretStorageReady}
                aria-label="Replace the nhentai API key"
                onClick={() => {
                  setEditing(true);
                  setDone("");
                }}
                className={cn("pointer-coarse:h-9", GHOST)}
              >
                Replace
              </Button>
              <Button
                type="button" variant="ghost" size="sm" disabled={pending}
                aria-label="Remove the nhentai API key"
                onClick={() => void submit("")}
                className={cn(GHOST, "pointer-coarse:h-9 hover:bg-destructive/10 hover:text-destructive")}
              >
                Remove
              </Button>
            </div>
          </FieldBlock>
        )}
        {/* Always mounted, so screen readers hear the message when it appears. */}
        <p role="status" className={cn("font-mono text-[10px] tracking-wider text-[#5ac878] uppercase", done && "mt-2.5")}>
          {done ? (
            <span className="inline-flex items-center gap-1">
              <Check aria-hidden className="size-3.5" strokeWidth={2.6} /> {done === "saved" ? "Key saved." : "Key removed."}
            </span>
          ) : null}
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-sm leading-snug text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
