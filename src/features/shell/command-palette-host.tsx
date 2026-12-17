"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, useSyncExternalStore } from "react";

/** Its code loads the first time someone searches. */
const Palette = dynamic(() => import("./command-palette").then((m) => m.PaletteDialog), { ssr: false });

let open = false;
const listeners = new Set<() => void>();
function setOpen(next: boolean) {
  open = next;
  listeners.forEach((l) => l());
}

export const openPalette = () => setOpen(true);

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** `Ctrl K` (or `/`) anywhere in the app: find a file or go to a page. */
export function CommandPalette() {
  const isOpen = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => open,
    () => false,
  );
  const [used, setUsed] = useState(false);
  if (isOpen && !used) setUsed(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const combo = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
      if (!combo && !(e.key === "/" && !typing(e.target))) return;
      e.preventDefault();
      setOpen(!open || !combo);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return used ? <Palette open={isOpen} onClose={() => setOpen(false)} /> : null;
}
