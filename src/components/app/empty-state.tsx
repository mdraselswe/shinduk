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
        "mx-auto grid max-w-md justify-items-center gap-2 px-6 py-12 text-center md:py-20",
        className,
      )}
    >
      {art ? (
        <div className="mb-4 grid size-44 place-items-center rounded-full bg-(image:--hero) p-7 *:max-h-full">
          {art}
        </div>
      ) : null}
      <h2 className="text-xl font-bold">{title}</h2>
      {body ? <p className="text-[0.9375rem] text-pretty text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
