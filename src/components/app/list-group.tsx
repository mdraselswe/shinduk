import { ChevronRight, type LucideIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IconTile, type Tone } from "./icon-tile";

/**
 * Rows on one floating card, the way phone settings look, and calm enough for
 * a desktop. `title` sits above the block, `note` below it.
 */
export function ListGroup({
  title,
  action,
  note,
  children,
  className,
}: {
  title?: string;
  /** A small link or button beside the title. */
  action?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("grid min-w-0 content-start gap-3", className)}>
      {title || action ? (
        <div className="flex min-h-7 items-center justify-between gap-3 px-1">
          <h2 className="text-[1.0625rem] font-bold">{title}</h2>
          {action}
        </div>
      ) : null}
      <div className="divide-y overflow-hidden rounded-3xl bg-card shadow-(--shadow-card)">{children}</div>
      {note ? <p className="px-1 text-xs text-pretty text-muted-foreground">{note}</p> : null}
    </section>
  );
}

interface RowProps {
  icon?: LucideIcon;
  /** The colour of the icon's tile. */
  tone?: Tone;
  /** Replaces the icon (a thumbnail, an avatar). */
  leading?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  /** On the right: a value, a switch, a button. */
  trailing?: ReactNode;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  destructive?: boolean;
  className?: string;
}

const ROW = "flex min-h-16 w-full items-center gap-3.5 px-4 py-3 text-left md:px-5";
const PRESS =
  "outline-none transition-colors duration-(--motion-fast) hover:bg-muted/60 focus-visible:bg-muted active:bg-muted disabled:opacity-50";

/** One row: a link, a button, or plain text with something on the right. */
export function ListRow({
  icon,
  tone = "muted",
  leading,
  title,
  sub,
  trailing,
  href,
  onClick,
  disabled,
  destructive = false,
  className,
}: RowProps) {
  const body = (
    <>
      {leading ?? (icon ? <IconTile icon={icon} tone={destructive ? "danger" : tone} /> : null)}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className={cn("text-[0.9375rem] font-medium md:text-sm", destructive && "text-destructive")}>
          {title}
        </span>
        {sub ? (
          <span className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">{sub}</span>
        ) : null}
      </span>
      {trailing}
    </>
  );
  if (href) {
    return (
      <Link href={href as Route} className={cn(ROW, PRESS, className)}>
        {body}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground/60" />
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} disabled={disabled} className={cn(ROW, PRESS, className)}>
        {body}
      </button>
    );
  }
  return <div className={cn(ROW, className)}>{body}</div>;
}
