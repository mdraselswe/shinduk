"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { currentUser } from "@/features/session";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { MORE, TABS, useActive } from "./nav";
import { AccountAvatar } from "./sidebar";

const TAB =
  "group/tab grid h-(--tabs-h) content-center justify-items-center gap-0.5 text-[0.6875rem] leading-4 font-medium outline-none focus-visible:bg-muted";

function TabFace({ on, icon, label }: { on: boolean; icon: ReactNode; label: string }) {
  return (
    <>
      <span
        className={cn(
          "grid h-7 w-14 place-items-center rounded-full transition-[background-color,scale] duration-(--motion-base) ease-(--ease-ui) group-active/tab:scale-90 [&_svg]:size-5.5",
          on && "bg-tint",
        )}
      >
        {icon}
      </span>
      {label}
    </>
  );
}

/** The phone's bottom tabs. Hidden while files are selected (the action bar takes its place). */
export function TabBar() {
  const t = useT();
  const locale = useLocale();
  const active = useActive();
  const [open, setOpen] = useState(false);
  const moreOn = MORE.some((n) => active(n.href));
  const user = currentUser();
  const name = user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : "";
  return (
    <nav
      aria-label={t("nav.mobile")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-(--safe-b) md:hidden"
    >
      <div className="grid grid-cols-5">
        {TABS.map((item) => {
          const on = active(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={localeHref(locale, item.href)}
              aria-current={on ? "page" : undefined}
              onClick={(e) => {
                // Tapping the tab you are on goes back to the top, as in every phone app.
                if (!on || window.location.search) return;
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={cn(TAB, on ? "text-primary" : "text-muted-foreground")}
            >
              <TabFace on={on} icon={<Icon aria-hidden="true" />} label={t(item.label)} />
            </Link>
          );
        })}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={cn(TAB, moreOn ? "text-primary" : "text-muted-foreground")}
        >
          <TabFace on={moreOn} icon={<Ellipsis aria-hidden="true" />} label={t("app.more")} />
        </button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="sr-only">{t("app.more")}</DialogTitle>
          <div className="flex items-center gap-3">
            <AccountAvatar name={name} className="size-11 text-sm" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold">{name}</p>
              {user?.username ? <p className="truncate text-muted-foreground">@{user.username}</p> : null}
            </div>
          </div>
          <ul className="-mx-2 grid">
            {MORE.map((item) => {
              const on = active(item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={localeHref(locale, item.href)}
                    onClick={() => setOpen(false)}
                    aria-current={on ? "page" : undefined}
                    className={cn(
                      "flex min-h-13 items-center gap-4 rounded-lg px-2 text-base outline-none focus-visible:bg-accent active:bg-accent",
                      on && "font-medium text-primary",
                    )}
                  >
                    <Icon
                      aria-hidden="true"
                      className={cn("size-5.5 shrink-0", !on && "text-muted-foreground")}
                    />
                    {t(item.label)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
