"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePhone } from "@/hooks/use-media";
import { useT } from "@/i18n/client";

/**
 * One dialog, two shapes: a centred window on a desktop, and on a phone a
 * bottom sheet that follows the finger and closes with a swipe or the back
 * button. Same parts and props either way.
 */
const SheetContext = React.createContext(false);

function Dialog({
  open,
  onOpenChange,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}) {
  const sheet = usePhone();
  const Root = sheet ? DrawerPrimitive.Root : DialogPrimitive.Root;
  return (
    <SheetContext value={sheet}>
      <Root open={open} onOpenChange={(next: boolean) => onOpenChange?.(next)}>
        {children}
      </Root>
    </SheetContext>
  );
}

/** Rounded top, a grab handle, room for the home indicator; scrolls inside when tall. */
function Sheet({ className, children, ...props }: DrawerPrimitive.Popup.Props) {
  return (
    <DrawerPrimitive.VirtualKeyboardProvider>
      <DrawerPrimitive.Portal>
        <DrawerPrimitive.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-scrim opacity-[calc(0.45*(1-var(--drawer-swipe-progress,0)))] transition-opacity duration-[380ms] ease-(--ease-sheet) data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0" />
        <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-end">
          <DrawerPrimitive.Popup
            data-slot="dialog-content"
            data-sheet=""
            className={cn(
              "-mb-12 max-h-[calc(100dvh-var(--safe-t)-0.5rem)] w-full [transform:translateY(var(--drawer-swipe-movement-y,0px))] touch-auto overflow-y-auto overscroll-contain rounded-t-[1.75rem] bg-popover text-sm text-popover-foreground shadow-(--shadow-overlay) transition-transform duration-[380ms] ease-(--ease-sheet) will-change-transform outline-none data-ending-style:[transform:translateY(100%)] data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)] data-starting-style:[transform:translateY(100%)] data-swiping:duration-0 data-swiping:select-none",
              className,
              "max-w-none",
            )}
            {...props}
          >
            <div aria-hidden="true" className="mx-auto mt-2.5 h-1.25 w-10 rounded-full bg-foreground/15" />
            <DrawerPrimitive.Content className="grid gap-5 px-5 pt-4 pb-[calc(var(--safe-b)+var(--drawer-keyboard-inset,0px)+4.25rem)]">
              {children}
            </DrawerPrimitive.Content>
          </DrawerPrimitive.Popup>
        </DrawerPrimitive.Viewport>
      </DrawerPrimitive.Portal>
    </DrawerPrimitive.VirtualKeyboardProvider>
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: Omit<DialogPrimitive.Popup.Props, "className" | "render" | "style"> & {
  className?: string;
  showCloseButton?: boolean;
}) {
  const t = useT();
  const sheet = React.use(SheetContext);
  if (sheet) {
    return (
      <Sheet className={className} {...props}>
        {children}
      </Sheet>
    );
  }
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-50 bg-scrim/40 duration-(--motion-base) ease-(--ease-ui) data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:duration-(--motion-fast) data-closed:fade-out-0"
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid max-h-[min(46rem,calc(100dvh-3rem))] w-full max-w-md -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto overscroll-contain rounded-3xl bg-popover p-7 text-sm text-popover-foreground shadow-(--shadow-overlay) duration-(--motion-base) ease-(--ease-ui) outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.97] data-closed:animate-out data-closed:duration-(--motion-fast) data-closed:fade-out-0 data-closed:zoom-out-[0.98]",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={<Button variant="ghost" className="absolute top-5 right-5 bg-muted" size="icon-sm" />}
          >
            <XIcon aria-hidden="true" />
            <span className="sr-only">{t("common.close")}</span>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("grid gap-1.5 md:pr-8", className)} {...props} />;
}

/** Buttons: side by side at the end on a desktop, full width with the main one on top on a phone. */
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 md:flex-row md:justify-end", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-xl leading-snug font-bold tracking-[-0.025em] md:text-lg", className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-pretty text-muted-foreground", className)}
      {...props}
    />
  );
}

/** Covers the whole window at any size (the media viewer). */
function FullScreenDialog({
  open,
  onOpenChange,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup
          className={cn(
            "fixed inset-0 z-50 h-dvh w-full overflow-hidden outline-none data-open:animate-in data-open:duration-(--motion-base) data-open:fade-in-0 data-closed:animate-out data-closed:duration-(--motion-fast) data-closed:fade-out-0",
            className,
          )}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FullScreenDialog,
};
