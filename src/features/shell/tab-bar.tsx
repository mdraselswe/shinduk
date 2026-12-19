"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { IconTile, toneAt } from "@/components/app/icon-tile";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { currentUser } from "@/features/session";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { MORE, TABS, useActive } from "./nav";
import { AccountAvatar } from "./sidebar";

const TAB =
  "group/tab absolute top-0 left-0 flex h-12 items-center justify-center gap-2 rounded-xl text-[0.8125rem] font-semibold outline-none transition-[translate,color] duration-(--motion-slow) ease-(--ease-ui) focus-visible:ring-2 focus-visible:ring-bar-foreground [&_svg]:size-5.5 [&_svg]:shrink-0";

/**
 * The tab you are on is wide and shows its name; the others are 3rem squares,
 * 0.25rem apart. Places are set with `translate`, so when the tab changes the
 * coloured face and the icons slide instead of jumping.
 */
const WIDE = "100cqw - 13rem";
const place = (i: number, active: number) => ({
  translate: `calc(${String(i * 3.25)}rem + ${i > active ? `${WIDE} - 3rem` : "0rem"}) 0`,
});
const look = (on: boolean) =>
  on ? "w-[calc(100cqw-13rem)] px-3.5 text-primary-foreground" : "w-12 text-bar-foreground";

function TabFace({ on, icon, label }: { on: boolean; icon: ReactNode; label: string }) {
  return (
    <>
      <span className="transition-[scale] duration-(--motion-fast) ease-(--ease-ui) group-active/tab:scale-85">
        {icon}
      </span>
      <span className={on ? "appear truncate" : "sr-only"}>{label}</span>
    </>
  );
}

/** The phone's tabs, on a bar that floats above the page. Hidden while files are selected (the action bar takes its place). */
export function TabBar() {
  const t = useT();
  const locale = useLocale();
  const active = useActive();
  const [open, setOpen] = useState(false);
  const tab = TABS.findIndex((n) => active(n.href));
  // Anything that isn't a tab of its own is behind "More", the last place.
  const at = tab === -1 ? TABS.length : tab;
  const moreOn = tab === -1;
  const user = currentUser();
  const name = user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : "";
  return (
    <>
      {/* The page fades out under the bar, so no text peeks out around it. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-[calc(var(--safe-b)+7rem)] bg-linear-to-t from-background via-background/80 to-transparent md:hidden"
      />
      <nav
        aria-label={t("nav.mobile")}
        className="fixed inset-x-4 bottom-[calc(var(--safe-b)+0.75rem)] z-40 mx-auto max-w-md rounded-3xl bg-bar p-2 shadow-(--shadow-overlay) md:hidden"
      >
        <div className="@container relative h-12">
          <span
            aria-hidden="true"
            style={place(at, at)}
            className="absolute top-0 left-0 h-12 w-[calc(100cqw-13rem)] rounded-xl face transition-[translate] duration-(--motion-slow) ease-(--ease-ui)"
          />
          {TABS.map((item, i) => {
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
                style={place(i, at)}
                className={cn(TAB, look(on))}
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
            style={place(TABS.length, at)}
            className={cn(TAB, look(moreOn))}
          >
            <TabFace on={moreOn} icon={<Ellipsis aria-hidden="true" />} label={t("app.more")} />
          </button>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle className="sr-only">{t("app.more")}</DialogTitle>
            <div className="flex items-center gap-3">
              <AccountAvatar name={name} className="size-12 text-base" />
              <div className="min-w-0">
                <p className="truncate text-lg font-bold">{name}</p>
                {user?.username ? <p className="truncate text-muted-foreground">@{user.username}</p> : null}
              </div>
            </div>
            <ul className="grid grid-cols-2 gap-2.5">
              {MORE.map((item, i) => {
                const on = active(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={localeHref(locale, item.href)}
                      onClick={() => setOpen(false)}
                      aria-current={on ? "page" : undefined}
                      className={cn(
                        "flex min-h-16 items-center gap-3 rounded-2xl bg-muted p-2.5 text-[0.9375rem] font-semibold transition-[scale] duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]",
                        on && "ring-2 ring-primary",
                      )}
                    >
                      <IconTile icon={item.icon} tone={toneAt(i)} />
                      <span className="min-w-0 truncate">{t(item.label)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </DialogContent>
        </Dialog>
      </nav>
    </>
  );
}
