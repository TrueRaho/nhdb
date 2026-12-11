"use client";

import { useLayoutEffect, useState, type CSSProperties } from "react";

export type ScrollEdges = { start: boolean; end: boolean };

/**
 * Which ends of a horizontally scrolling strip have more beyond them. A strip
 * with a hidden scrollbar otherwise looks complete: the phone's filter tabs
 * ended at "artists" on a 390 px screen, and "groups" and "pages" were there
 * only for someone who thought to scroll.
 *
 * Takes the strip through `attach`, a callback ref, not a ref object: a sheet
 * mounts its content when it opens, and an effect keyed on a ref object would
 * not see the element arrive.
 */
export function useScrollEdges<T extends HTMLElement>(): {
  attach: (el: T | null) => void; element: T | null; edges: ScrollEdges;
} {
  const [element, attach] = useState<T | null>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ start: false, end: false });
  useLayoutEffect(() => {
    const el = element;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      resize?.disconnect();
    };
  }, [element]);
  return { attach, element, edges };
}

/** Fades the ends that have more beyond them, so the strip reads as cut off. */
export function edgeFade({ start, end }: ScrollEdges, width = 28): CSSProperties {
  if (!start && !end) return {};
  const image = `linear-gradient(to right, ${start ? `transparent, black ${width}px` : "black"}, ${
    end ? `black calc(100% - ${width}px), transparent` : "black"})`;
  return { maskImage: image, WebkitMaskImage: image };
}
