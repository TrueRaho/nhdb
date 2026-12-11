"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * What a hand-rolled modal sheet owes keyboard and screen-reader users — the
 * desktop layout gets it from the Dialog primitive, the phone sheets are plain
 * markup. While `active`: focus moves into `panel` (give it tabIndex={-1}),
 * Tab cycles inside it, Esc calls `onClose`; afterwards focus returns to where
 * it was. The panel itself carries role="dialog" and aria-modal.
 */
export function useSheetDialog(active: boolean, onClose: () => void, panel: RefObject<HTMLElement | null>) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!active) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      const root = panel.current;
      if (!root) return;
      // A field that uses Esc itself (cancelling an edit) prevents the default.
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        close.current();
        return;
      }
      if (e.key !== "Tab") return;
      // tabIndex -1 also drops the buttons of a toolbar that are not its Tab
      // stop (useRovingFocus): Tab never lands on them, so neither may the wrap.
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
        .filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !root.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [active, panel]);
}
