import type { ComponentProps, ReactNode } from "react";
import { Parallax } from "@/components/motion/parallax";
import { cn } from "@/lib/utils";

/**
 * The stage for full-page states (404, error, offline): a scene that follows
 * the pointer a little, then the title, text and actions.
 *
 *   <StatusScene art={<Planet />} title={t("…")} body={t("…")} actions={<ButtonLink …/>} />
 *
 * The text appears at once (it is the page's main content); only the actions
 * rise in, a moment later. Pass `className="flex-1"` when it fills a <main>.
 */
export function StatusScene({
  art,
  title,
  body,
  actions,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  art: ReactNode;
  title: ReactNode;
  body: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Parallax
      className={cn(
        "relative isolate grid min-h-[70svh] place-content-center justify-items-center gap-5 overflow-hidden px-4 py-20 text-center",
        className,
      )}
      {...props}
    >
      <div className="mb-2">{art}</div>
      <h1 className="max-w-xl text-2xl font-semibold text-balance sm:text-3xl">{title}</h1>
      <div className="max-w-md text-pretty text-muted-foreground">{body}</div>
      {actions ? (
        <div className="mt-2 flex animate-in flex-wrap justify-center gap-3 delay-300 duration-(--motion-slow) ease-out-expo fill-mode-both fade-in slide-in-from-bottom-2">
          {actions}
        </div>
      ) : null}
      {children}
    </Parallax>
  );
}
