import type { ComponentProps, CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Hairline chest with files (a photo, a document, a video) floating into it.
 * House style: 1.5px strokes, currentColor, one text-primary accent and the
 * brass clasp in text-highlight. Decorative (aria-hidden).
 */
export function ChestScene({ className, ...props }: ComponentProps<"svg">) {
  const i = (n: number) => ({ "--i": n }) as CSSProperties;
  return (
    <svg
      viewBox="0 0 320 260"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("draw text-muted-foreground", className)}
      {...props}
    >
      {/* floor shadow */}
      <ellipse cx="160" cy="236" rx="110" ry="10" strokeDasharray="2 5" opacity={0.5} />

      {/* files floating in */}
      <g className="float" style={i(0)}>
        <rect x="52" y="34" width="54" height="44" rx="5" pathLength={1} style={i(1)} />
        <path d="M58 70 L74 54 L86 64 L94 58 L100 70" pathLength={1} style={i(2)} />
        <circle
          cx="90"
          cy="46"
          r="4"
          className="text-highlight"
          stroke="currentColor"
          pathLength={1}
          style={i(3)}
        />
      </g>
      <g className="float" style={i(1)}>
        <path d="M140 14 h30 l12 12 v42 h-42 z" pathLength={1} style={i(4)} />
        <path d="M170 14 v12 h12 M148 40 h26 M148 48 h26 M148 56 h16" pathLength={1} style={i(5)} />
      </g>
      <g className="float" style={i(2)}>
        <rect x="214" y="40" width="56" height="40" rx="5" pathLength={1} style={i(6)} />
        <path
          d="M236 52 L250 60 L236 68 Z"
          className="text-primary"
          stroke="currentColor"
          pathLength={1}
          style={i(7)}
        />
      </g>

      {/* motion trails */}
      <path d="M80 86 C 90 110, 110 120, 130 128" strokeDasharray="2 5" opacity={0.6} />
      <path d="M161 74 L161 120" strokeDasharray="2 5" opacity={0.6} />
      <path d="M240 88 C 230 110, 210 120, 190 128" strokeDasharray="2 5" opacity={0.6} />

      {/* the chest: open lid, body, straps */}
      <g className="text-foreground" stroke="currentColor">
        <path d="M70 150 C 70 112, 250 112, 250 150" pathLength={1} style={i(8)} />
        <path d="M70 150 L250 150" pathLength={1} style={i(9)} />
        <rect x="70" y="150" width="180" height="78" rx="8" pathLength={1} style={i(10)} />
        <path d="M118 120 L118 228 M202 120 L202 228" pathLength={1} style={i(11)} />
        <path d="M70 178 L250 178" opacity={0.5} pathLength={1} style={i(12)} />
      </g>
      {/* brass clasp */}
      <rect
        x="148"
        y="142"
        width="24"
        height="30"
        rx="5"
        className="text-highlight"
        stroke="currentColor"
        pathLength={1}
        style={i(13)}
      />
      <circle
        cx="160"
        cy="158"
        r="3"
        className="text-highlight"
        stroke="currentColor"
        pathLength={1}
        style={i(14)}
      />
      {/* sparkles */}
      <g className="text-primary" stroke="currentColor">
        <path d="M284 120 v12 M278 126 h12" className="twinkle" style={i(1)} />
        <path d="M36 128 v8 M32 132 h8" className="twinkle" style={i(2)} />
      </g>
    </svg>
  );
}
