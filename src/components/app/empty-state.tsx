import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Illustration, a title, a line of help and an action, centred. */
export function EmptyState({
  art,
  title,
  body,
  action,
  className,
}: {
  art?: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mx-auto grid max-w-md justify-items-center gap-3 py-12 text-center", className)}>
      {art ? <div className="w-40">{art}</div> : null}
      <h2 className="font-heading text-xl font-semibold">{title}</h2>
      {body ? <p className="text-pretty text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
