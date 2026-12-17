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
    <div
      className={cn(
        "mx-auto grid max-w-sm justify-items-center gap-2 px-4 py-14 text-center md:py-24",
        className,
      )}
    >
      {art ? <div className="mb-2 w-32">{art}</div> : null}
      <h2 className="text-lg font-semibold">{title}</h2>
      {body ? <p className="text-sm text-pretty text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
