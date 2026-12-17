"use client";

import {
  CloudUpload,
  Files,
  House,
  Images,
  Link2,
  LockKeyhole,
  Menu,
  Settings,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button-link";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { site } from "@/config";
import { ROUTES } from "@/config/routes";
import { AppGate, startBackground, startQueueWatch, startSession, useSession } from "@/features/session";
import { useLocale, useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { telegram } from "@/infrastructure/telegram";
import { UploadDock } from "./upload-dock";

interface NavItem {
  href: string;
  label: MessageKey;
  icon: LucideIcon;
  /** Shown in the phone's bottom bar (the rest go under "More"). */
  primary?: boolean;
}

const NAV: readonly NavItem[] = [
  { href: ROUTES.app, label: "app.home", icon: House, primary: true },
  { href: ROUTES.files, label: "app.files", icon: Files, primary: true },
  { href: ROUTES.photos, label: "app.photos", icon: Images, primary: true },
  { href: ROUTES.upload, label: "app.upload", icon: CloudUpload, primary: true },
  { href: ROUTES.vault, label: "app.vault", icon: LockKeyhole },
  { href: ROUTES.shares, label: "app.shares", icon: Link2 },
  { href: ROUTES.trash, label: "app.trash", icon: Trash2 },
  { href: ROUTES.settings, label: "app.settings", icon: Settings },
];

function useActive() {
  const pathname = usePathname();
  const locale = useLocale();
  return (href: string) => {
    const target = localeHref(locale, href).replace(/\/$/, "");
    const here = pathname.replace(/\/$/, "");
    return href === ROUTES.app ? here === target : here === target || here.startsWith(`${target}/`);
  };
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const state = useSession();
  useEffect(() => startSession(), []);
  const ready = state.status === "ready";
  const leader = ready && state.leader;
  useEffect(() => (leader ? startBackground() : undefined), [leader]);
  useEffect(() => (ready ? startQueueWatch() : undefined), [ready]);

  if (state.status !== "ready") return <AppGate state={state} />;
  return (
    <div className="flex min-h-dvh">
      <Sidebar name={[state.user.firstName, state.user.lastName].filter(Boolean).join(" ")} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        {!state.leader ? (
          <p className="border-b bg-info/10 px-4 py-2 text-center text-sm text-foreground">
            {t("app.otherTab")}
          </p>
        ) : null}
        <main id="content" className="flex-1 px-4 pt-5 pb-28 md:px-8 md:pt-8 md:pb-12">
          {children}
        </main>
      </div>
      <BottomBar />
      <UploadDock />
    </div>
  );
}

function NavLinks({ items, onNavigate }: { items: readonly NavItem[]; onNavigate?: () => void }) {
  const t = useT();
  const locale = useLocale();
  const active = useActive();
  return (
    <>
      {items.map((item) => {
        const on = active(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={localeHref(locale, item.href)}
            onClick={onNavigate}
            aria-current={on ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-(--control-radius) px-3 py-2 text-sm font-medium transition-colors duration-(--motion-fast)",
              on
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon aria-hidden="true" className="size-4.5" />
            {t(item.label)}
          </Link>
        );
      })}
    </>
  );
}

function Sidebar({ name }: { name: string }) {
  const t = useT();
  const locale = useLocale();
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r bg-sidebar p-4 md:flex">
      <Link href={localeHref(locale, ROUTES.app)} aria-label={site.name} className="mb-6 rounded-md px-2">
        <Logo name={site.name} />
      </Link>
      <nav aria-label={t("app.nav")} className="grid gap-1">
        <NavLinks items={NAV} />
      </nav>
      <div className="mt-auto grid gap-3">
        {telegram().testMode ? <Badge variant="outline">{t("app.testMode")}</Badge> : null}
        <AccountRow name={name} />
      </div>
    </aside>
  );
}

function AccountRow({ name }: { name: string }) {
  const t = useT();
  const locale = useLocale();
  const initials = name
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-2.5">
      <Avatar className="size-8">
        <AvatarFallback className="bg-primary/15 text-xs font-semibold text-primary">
          {initials || "?"}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">{t("settings.signedIn")}</p>
      </div>
      <ButtonLink
        href={localeHref(locale, ROUTES.settings)}
        variant="ghost"
        size="icon-sm"
        aria-label={t("app.settings")}
        title={t("app.settings")}
      >
        <Settings aria-hidden="true" />
      </ButtonLink>
    </div>
  );
}

function TopBar() {
  const locale = useLocale();
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 md:px-8">
      <Link href={localeHref(locale, ROUTES.app)} aria-label={site.name} className="rounded-md md:hidden">
        <Logo name={site.name} />
      </Link>
      <div className="ml-auto flex items-center gap-1">
        <LocaleSwitcher />
        <ThemeToggle />
      </div>
    </header>
  );
}

function BottomBar() {
  const t = useT();
  const locale = useLocale();
  const active = useActive();
  const [open, setOpen] = useState(false);
  const primary = NAV.filter((n) => n.primary);
  const rest = NAV.filter((n) => !n.primary);
  const moreActive = rest.some((n) => active(n.href));
  return (
    <nav
      aria-label={t("nav.mobile")}
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      {primary.map((item) => {
        const on = active(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={localeHref(locale, item.href)}
            aria-current={on ? "page" : undefined}
            className={cn(
              "grid justify-items-center gap-0.5 py-2 text-[0.7rem] font-medium",
              on ? "text-primary" : "text-muted-foreground",
            )}
          >
            <Icon aria-hidden="true" className="size-5" />
            {t(item.label)}
          </Link>
        );
      })}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          render={
            <button
              type="button"
              className={cn(
                "grid justify-items-center gap-0.5 py-2 text-[0.7rem] font-medium",
                moreActive ? "text-primary" : "text-muted-foreground",
              )}
            />
          }
        >
          <Menu aria-hidden="true" className="size-5" />
          {t("app.more")}
        </SheetTrigger>
        <SheetContent side="bottom" className="rounded-t-2xl pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <SheetTitle className="px-4 pt-4">{t("app.more")}</SheetTitle>
          <div className="grid gap-1 p-3">
            <NavLinks items={rest} onNavigate={() => setOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
