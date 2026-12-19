import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Teal, blue, amber, violet, coral; `muted` for what needs no colour. */
export type Tone = 1 | 2 | 3 | 4 | 5 | "muted" | "danger";

const TONES: Record<Tone, string> = {
  1: "bg-tone-1 text-ink-1",
  2: "bg-tone-2 text-ink-2",
  3: "bg-tone-3 text-ink-3",
  4: "bg-tone-4 text-ink-4",
  5: "bg-tone-5 text-ink-5",
  muted: "bg-muted text-muted-foreground",
  danger: "bg-destructive/10 text-destructive",
};

/** The same colour for the same place in a list (folders, sources). */
export const toneAt = (index: number): Tone => ((index % 5) + 1) as 1 | 2 | 3 | 4 | 5;

/** An icon on its pastel tile: the app's small spots of colour. */
export function IconTile({
  icon: Icon,
  tone = "muted",
  className,
  iconClassName,
}: {
  icon: LucideIcon;
  tone?: Tone;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid size-10 shrink-0 place-items-center rounded-lg", TONES[tone], className)}
    >
      <Icon className={cn("size-5", iconClassName)} />
    </span>
  );
}
