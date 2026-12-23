"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";

const SLOP = 8;
const MAX_ZOOM = 6;
const DOUBLE_TAP_MS = 280;
const SLIDE_MS = 240;
const SETTLE = `transform ${String(SLIDE_MS)}ms cubic-bezier(0.32, 0.72, 0, 1)`;

interface Handlers {
  canPrev: boolean;
  canNext: boolean;
  zoomable: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onTap: () => void;
  /** Zoomed in: the picture is looked at closely. */
  onZoom: () => void;
}

/**
 * The gestures of a photo viewer: swipe to the next one, pull down to close,
 * pinch, double-tap or Ctrl+wheel to zoom, drag to look around. Everything
 * moves with `transform` straight on the elements, so React never renders
 * during a gesture.
 *
 * `trackRef` holds the current picture and its neighbours; `pictureRef` is zoomed.
 * `id` is the file on screen: when it changes, zoom and position start over.
 */
export function useViewerGestures(
  stageRef: RefObject<HTMLElement | null>,
  trackRef: RefObject<HTMLElement | null>,
  pictureRef: RefObject<HTMLElement | null>,
  id: string,
  handlers: Handlers,
): { zoomBy: (factor: number) => void } {
  const zoom = useRef({ scale: 1, x: 0, y: 0 });

  const applyZoom = (smooth: boolean) => {
    const el = pictureRef.current;
    if (!el) return;
    const z = zoom.current;
    const limitX = (el.clientWidth * (z.scale - 1)) / 2;
    const limitY = (el.clientHeight * (z.scale - 1)) / 2;
    z.x = Math.max(-limitX, Math.min(limitX, z.x));
    z.y = Math.max(-limitY, Math.min(limitY, z.y));
    el.style.transition = smooth ? SETTLE : "none";
    el.style.transform = `translate(${String(z.x)}px, ${String(z.y)}px) scale(${String(z.scale)})`;
    if (z.scale > 1.1) handlers.onZoom();
  };
  /** Zooms around a point of the stage (its centre is 0, 0). */
  const zoomAt = (scale: number, px: number, py: number, smooth: boolean) => {
    const z = zoom.current;
    const next = Math.min(MAX_ZOOM, Math.max(1, scale));
    const ratio = next / z.scale;
    z.x = px - (px - z.x) * ratio;
    z.y = py - (py - z.y) * ratio;
    z.scale = next;
    applyZoom(smooth);
  };
  const moveTrack = (x: number, y: number, smooth: boolean) => {
    const el = trackRef.current;
    if (!el) return;
    const pulled = Math.min(1, Math.abs(y) / 400);
    el.style.transition = smooth ? SETTLE : "none";
    el.style.transform = `translate(${String(x)}px, ${String(y)}px) scale(${String(1 - pulled * 0.15)})`;
    stageRef.current?.style.setProperty("--pulled", String(pulled));
  };

  const latest = useEffectEvent(() => ({ ...handlers, applyZoom, zoomAt, moveTrack }));

  // Another file: back to the middle, not zoomed, before it is painted.
  useLayoutEffect(() => {
    zoom.current = { scale: 1, x: 0, y: 0 };
    const now = latest();
    now.applyZoom(false);
    now.moveTrack(0, 0, false);
  }, [id]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const points = new Map<number, { x: number; y: number }>();
    let start = { x: 0, y: 0, at: 0 };
    let axis: "x" | "y" | "pan" | null = null;
    let pinch: { distance: number; scale: number } | null = null;
    let lastTap = { x: 0, y: 0, at: -1000 };
    let tapTimer: ReturnType<typeof setTimeout> | undefined;
    let slideTimer: ReturnType<typeof setTimeout> | undefined;

    const centre = (x: number, y: number) => {
      const box = el.getBoundingClientRect();
      return { x: x - box.left - box.width / 2, y: y - box.top - box.height / 2 };
    };
    const ignored = (target: EventTarget | null) =>
      target instanceof Element && target.closest("button, a, video, audio, iframe, pre") !== null;

    const down = (e: PointerEvent) => {
      if (ignored(e.target) || (e.pointerType === "mouse" && e.button !== 0)) return;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (points.size === 2) {
        const [a, b] = [...points.values()];
        const now = latest();
        if (a && b && now.zoomable)
          pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: zoom.current.scale };
        axis = "pan";
        now.moveTrack(0, 0, true);
      } else if (points.size === 1) {
        start = { x: e.clientX, y: e.clientY, at: e.timeStamp };
        axis = null;
      }
    };

    const move = (e: PointerEvent) => {
      const before = points.get(e.pointerId);
      if (!before) return;
      const to = { x: e.clientX, y: e.clientY };
      points.set(e.pointerId, to);
      const now = latest();
      if (pinch && points.size === 2) {
        const [a, b] = [...points.values()];
        if (!a || !b) return;
        const middle = centre((a.x + b.x) / 2, (a.y + b.y) / 2);
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        now.zoomAt((pinch.scale * distance) / Math.max(1, pinch.distance), middle.x, middle.y, false);
        return;
      }
      const dx = to.x - start.x;
      const dy = to.y - start.y;
      if (!axis && Math.hypot(dx, dy) > SLOP) {
        el.setPointerCapture(e.pointerId);
        axis = zoom.current.scale > 1 ? "pan" : Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
      if (axis === "pan" && zoom.current.scale > 1) {
        zoom.current.x += to.x - before.x;
        zoom.current.y += to.y - before.y;
        now.applyZoom(false);
      } else if (axis === "x") {
        // Past the first or last one it pulls back, like a rubber band.
        now.moveTrack((dx > 0 ? now.canPrev : now.canNext) ? dx : dx / 4, 0, false);
      } else if (axis === "y") {
        now.moveTrack(0, Math.max(0, dy), false);
      }
    };

    const tap = (e: PointerEvent) => {
      const now = latest();
      const near = Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
      if (now.zoomable && near && e.timeStamp - lastTap.at < DOUBLE_TAP_MS) {
        clearTimeout(tapTimer);
        lastTap = { x: 0, y: 0, at: -1000 };
        const p = centre(e.clientX, e.clientY);
        now.zoomAt(zoom.current.scale > 1 ? 1 : 2.5, p.x, p.y, true);
        return;
      }
      lastTap = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      tapTimer = setTimeout(now.onTap, now.zoomable ? DOUBLE_TAP_MS : 0);
    };

    const up = (e: PointerEvent) => {
      if (!points.delete(e.pointerId)) return;
      if (points.size > 0) return;
      const now = latest();
      const lifted = e.type === "pointerup";
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const ms = Math.max(1, e.timeStamp - start.at);
      if (pinch) pinch = null;
      else if (!axis && lifted) tap(e);
      else if (axis === "x") {
        const go = dx > 0 ? (now.canPrev ? now.onPrev : null) : now.canNext ? now.onNext : null;
        const far = Math.abs(dx) > el.clientWidth * 0.25 || Math.abs(dx) / ms > 0.45;
        if (lifted && far && go) {
          now.moveTrack(Math.sign(dx) * (el.clientWidth + 16), 0, true);
          slideTimer = setTimeout(go, SLIDE_MS);
        } else now.moveTrack(0, 0, true);
      } else if (axis === "y") {
        if (lifted && (dy > 130 || (dy > 40 && dy / ms > 0.6))) {
          now.moveTrack(0, el.clientHeight, true);
          now.onClose();
        } else now.moveTrack(0, 0, true);
      }
      axis = null;
    };

    const wheel = (e: WheelEvent) => {
      const now = latest();
      if (!e.ctrlKey || !now.zoomable) return;
      e.preventDefault();
      const p = centre(e.clientX, e.clientY);
      now.zoomAt(zoom.current.scale * Math.exp(-e.deltaY / 180), p.x, p.y, false);
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      clearTimeout(tapTimer);
      clearTimeout(slideTimer);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
    };
  }, [stageRef]);

  return { zoomBy: (factor) => zoomAt(zoom.current.scale * factor, 0, 0, true) };
}
