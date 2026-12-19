import { cn } from "@/lib/utils";

/** A small circular progress indicator; `value` 0–1, or null for an indeterminate spin. */
export function ProgressRing({
  value,
  size = 28,
  stroke = 3,
  className,
  label,
}: {
  value: number | null;
  size?: number;
  stroke?: number;
  className?: string;
  label?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0.25 : Math.max(0, Math.min(1, value));
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      role={label ? "progressbar" : undefined}
      aria-label={label}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-valuenow={label && value !== null ? Math.round(pct * 100) : undefined}
      aria-hidden={label ? undefined : true}
      className={cn(
        "shrink-0 -rotate-90",
        value === null && "animate-spin motion-reduce:animate-none",
        className,
      )}
    >
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-muted" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - pct)}
        className="stroke-primary transition-[stroke-dashoffset] duration-(--motion-base) ease-(--ease-out)"
      />
    </svg>
  );
}

/** A thin bar, for lists. */
export function ProgressBar({
  value,
  className,
  label,
}: {
  value: number;
  className?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(1, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct * 100)}
      className={cn("h-2 overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className="h-full origin-left rounded-full bg-primary bg-(image:--face) transition-transform duration-(--motion-base) ease-(--ease-out)"
        style={{ transform: `scaleX(${String(pct)})` }}
      />
    </div>
  );
}
