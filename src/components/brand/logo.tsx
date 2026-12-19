import { cn } from "@/lib/utils";

/**
 * The Shinduk chest: a domed lid, two straps and a brass clasp. Same drawing
 * as the generated app icon (scripts/generate-assets.ts). `lifted` opens the
 * lid a little (used when a backup finishes).
 */
export function LogoMark({ className, lifted = false }: { className?: string; lifted?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={cn("size-8 text-primary", className)}>
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="origin-[13px_30px] transition-transform duration-(--motion-slow) ease-(--ease-spring)"
        style={{ transform: lifted ? "rotate(-14deg) translateY(-2px)" : undefined }}
      >
        <path d="M13 30v-4c0-7.7 8.5-12 19-12s19 4.3 19 12v4" />
        <path d="M24 16.5v13.5M40 16.5v13.5" />
      </g>
      <rect
        x="13"
        y="30"
        width="38"
        height="20"
        rx="3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
      />
      <rect x="28.5" y="27" width="7" height="9.5" rx="2" className="fill-highlight" />
    </svg>
  );
}

/** The chest in white on the brand colour, as on the app icon. */
export function LogoTile({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg face", className)}>
      <LogoMark className="size-[70%] text-primary-foreground" />
    </span>
  );
}

export function Logo({ className, name }: { className?: string; name: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoTile className="size-9" />
      <span className="font-heading text-xl font-bold tracking-[-0.035em]">{name}</span>
    </span>
  );
}
