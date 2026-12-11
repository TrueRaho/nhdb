"use client";

import { useState, type KeyboardEvent } from "react";

const NEXT = new Set(["ArrowRight", "ArrowDown"]);
const PREV = new Set(["ArrowLeft", "ArrowUp"]);

/**
 * One Tab stop for a row of buttons (a toolbar): Tab enters the row at the
 * button used last, the arrows move along it, Home and End jump to its ends.
 * A title with twenty tags took forty Tab presses to get past (name + star
 * each); now it takes one per row. Spread `toolbar` on the container and
 * `item(i)` on its i-th button, in DOM order.
 */
export function useRovingFocus(count: number) {
  const [active, setActive] = useState(0);
  const current = Math.max(0, Math.min(active, count - 1));

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-roving]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    let next: number;
    if (NEXT.has(e.key)) next = (at + 1) % items.length;
    else if (PREV.has(e.key)) next = (at - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    setActive(next);
    items[next].focus();
  };

  return {
    toolbar: { role: "toolbar" as const, onKeyDown },
    item: (i: number) => ({
      tabIndex: i === current ? 0 : -1,
      onFocus: () => setActive(i),
      "data-roving": "",
    }),
  };
}
