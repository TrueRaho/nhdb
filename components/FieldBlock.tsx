import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// A labelled form field and the input style of the settings-style pages
// (/account, /favorites). Plain markup, no client state.

// 16px on phones (iOS zooms into smaller inputs on focus); the md: size must be
// restated or the Input primitive's md:text-sm wins.
export const inputClass =
  "h-10 rounded-lg border-nh-border bg-nh-input px-3 font-mono text-base text-nh-text-1 placeholder:text-nh-text-3 focus-visible:border-nh-accent focus-visible:ring-nh-accent/30 md:text-[13px]";

export function FieldBlock({ htmlFor, label, hint, className, children }: {
  /** Omitted when the block shows a stored value rather than an input. */
  htmlFor?: string;
  label: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  const labelClass = "font-mono text-[10px] tracking-[0.14em] text-nh-text-3 uppercase";
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {htmlFor ? <label htmlFor={htmlFor} className={labelClass}>{label}</label> : <span className={labelClass}>{label}</span>}
      {children}
      {hint && htmlFor && <p id={`${htmlFor}-hint`} className="text-xs leading-relaxed text-nh-text-3">{hint}</p>}
    </div>
  );
}
