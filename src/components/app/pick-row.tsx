import { ChevronRight, type LucideIcon } from "lucide-react";
import { IconTile, type Tone } from "./icon-tile";

/** A big row that starts something: a picker, a scan, a dialog. */
export function PickRow({
  icon,
  tone,
  title,
  sub,
  onClick,
}: {
  icon: LucideIcon;
  tone: Tone;
  title: string;
  sub?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/pick flex min-h-18 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-muted/60 focus-visible:bg-muted active:bg-muted md:px-5"
    >
      <IconTile icon={icon} tone={tone} className="size-11" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-[0.9375rem] font-semibold md:text-sm">{title}</span>
        {sub ? (
          <span className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">{sub}</span>
        ) : null}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4.5 shrink-0 text-muted-foreground transition-[translate] duration-(--motion-base) group-hover/pick:translate-x-0.5"
      />
    </button>
  );
}
