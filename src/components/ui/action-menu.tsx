"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { usePhone } from "@/hooks/use-media";
import { cn } from "@/lib/utils";

export interface Action {
  key: string;
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** A tick: the current choice in a list of choices. */
  checked?: boolean;
  /** Starts a new group. */
  divide?: boolean;
}

/** Where a menu opens: the button that was pressed, or the pointer for a right click. */
export type MenuAnchor = Element | { x: number; y: number };

const anchorOf = (anchor: MenuAnchor) =>
  anchor instanceof Element
    ? anchor
    : { getBoundingClientRect: () => DOMRect.fromRect({ x: anchor.x, y: anchor.y, width: 0, height: 0 }) };

/**
 * A list of actions: a menu next to what was pressed, or a bottom sheet on a
 * phone. One per screen, opened for whichever item was pressed, instead of one
 * per row.
 */
export function ActionMenu({
  open,
  anchor,
  onClose,
  title,
  header,
  actions,
}: {
  open: boolean;
  anchor: MenuAnchor | null;
  onClose: () => void;
  /** Names the menu for screen readers, and heads the sheet. */
  title: string;
  /** Richer heading for the sheet (a thumbnail with the file's name). */
  header?: ReactNode;
  actions: readonly Action[];
}) {
  const phone = usePhone();
  // Keep what was shown while the menu fades out.
  const [shown, setShown] = useState({ title, header, actions, anchor });
  if (open && (shown.actions !== actions || shown.anchor !== anchor || shown.title !== title))
    setShown({ title, header, actions, anchor });

  if (phone) {
    return (
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent>
          {shown.header ?? null}
          <DialogTitle className={cn(shown.header && "sr-only")}>{shown.title}</DialogTitle>
          <ul className="-mx-2 grid">
            {shown.actions.map((a) => {
              const Icon = a.icon;
              return (
                <li key={a.key} className={cn(a.divide && "mt-1.5 border-t pt-1.5")}>
                  <button
                    type="button"
                    disabled={a.disabled}
                    aria-pressed={a.checked}
                    onClick={() => {
                      onClose();
                      a.onSelect();
                    }}
                    className={cn(
                      "flex min-h-13 w-full items-center gap-4 rounded-2xl px-3 text-left text-base font-medium outline-none focus-visible:bg-accent active:bg-accent disabled:opacity-50",
                      a.destructive && "text-destructive",
                      a.checked && "font-medium text-primary",
                    )}
                  >
                    {Icon ? (
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          "size-5.5 shrink-0",
                          !a.destructive && !a.checked && "text-muted-foreground",
                        )}
                      />
                    ) : null}
                    {a.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <MenuPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner
          className="isolate z-50 outline-none"
          anchor={shown.anchor ? anchorOf(shown.anchor) : undefined}
          align={shown.anchor instanceof Element ? "end" : "start"}
          side="bottom"
          sideOffset={8}
        >
          <MenuPrimitive.Popup
            aria-label={shown.title}
            className="max-h-(--available-height) min-w-56 origin-(--transform-origin) overflow-y-auto rounded-2xl bg-popover p-1.5 text-popover-foreground shadow-(--shadow-overlay) duration-(--motion-fast) ease-(--ease-ui) outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.97] data-closed:animate-out data-closed:fade-out-0"
          >
            {shown.actions.map((a) => {
              const Icon = a.icon;
              return (
                <div key={a.key} className={cn(a.divide && "mt-1.5 border-t pt-1.5")}>
                  <MenuPrimitive.Item
                    disabled={a.disabled}
                    onClick={a.onSelect}
                    className={cn(
                      "flex h-9.5 cursor-default items-center gap-3 rounded-xl px-3 text-sm font-medium outline-none select-none data-highlighted:bg-accent pointer-coarse:h-11 data-disabled:opacity-50",
                      a.destructive && "text-destructive data-highlighted:bg-destructive/10",
                      a.checked && "font-medium text-primary",
                    )}
                  >
                    {Icon ? (
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          "size-4 shrink-0",
                          !a.destructive && !a.checked && "text-muted-foreground",
                        )}
                      />
                    ) : null}
                    {a.label}
                  </MenuPrimitive.Item>
                </div>
              );
            })}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
