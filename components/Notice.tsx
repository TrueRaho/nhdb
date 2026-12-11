"use client";

import { useEffect } from "react";
import { X } from "lucide-react";

export type NoticeMessage = {
  text: string;
  tone: "error" | "info";
  /** Distinguishes two notices with the same text, so the second restarts the timer. */
  id: number;
};

/**
 * A short message at the bottom of the screen for something that happened
 * away from where the user is looking: a delete that the server refused after
 * the card was already gone, a link that held no title. It used to go to the
 * console only, so a failed delete looked like a card coming back on its own.
 * Errors stay until closed; information leaves after a few seconds.
 */
export function Notice({ notice, onDismiss }: { notice: NoticeMessage | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!notice || notice.tone === "error") return;
    const timer = setTimeout(onDismiss, 6000);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);

  // The live region stays mounted: a screen reader announces a change inside
  // it, not a region that appears with its text already in it.
  return (
    <div
      role={notice?.tone === "error" ? "alert" : "status"}
      className="pointer-events-none fixed inset-x-0 bottom-4 z-130 flex justify-center px-3"
    >
      {notice && (
        <div
          key={notice.id}
          className="pointer-events-auto flex max-w-md items-start gap-2 rounded-lg border bg-nh-surface-2 py-2 pr-1.5 pl-3 text-sm leading-snug text-nh-text-1 shadow-[0_8px_30px_rgba(0,0,0,0.5)]"
          style={{
            borderColor: notice.tone === "error" ? "rgba(255,107,107,0.5)" : "var(--nh-border-strong)",
            animation: "nhFadeIn 200ms ease",
          }}
        >
          <span className="py-0.5">{notice.text}</span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="grid size-6 shrink-0 place-items-center rounded-md text-nh-text-3 hover:bg-white/5 hover:text-nh-text-1"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
