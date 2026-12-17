"use client";

import { ChevronsUpDown, Languages, Monitor, Moon, Search, Settings, Sun } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { ActionMenu, type Action } from "@/components/ui/action-menu";
import { site, THEME_MODES } from "@/config";
import { LOCALES, localeName, localePath, splitLocale } from "@/config/locale";
import { ROUTES } from "@/config/routes";
import { useTheme } from "@/hooks/use-theme";
import { useLocale, useT } from "@/i18n/client";
import { telegram } from "@/infrastructure/telegram";
import { localeHref } from "@/lib/locale-href";
import { STORAGE_KEYS, writeStorage } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { openPalette } from "./command-palette-host";
import { SIDEBAR, useActive, type NavItem } from "./nav";

const THEME_ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

/** 248px with names from 1024px, a 64px rail of icons from 768px. */
export function Sidebar({ name }: { name: string }) {
  const t = useT();
  const locale = useLocale();
  const active = useActive();
  return (
    <aside className="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col border-r border-sidebar-border bg-sidebar px-2.5 pb-2.5 md:flex lg:w-62">
      <Link
        href={localeHref(locale, ROUTES.app)}
        aria-label={site.name}
        className="flex h-(--bar-h) items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:justify-center lg:px-2"
      >
        <LogoMark className="size-7 lg:hidden" />
        <Logo name={site.name} className="max-lg:hidden" />
      </Link>

      <button
        type="button"
        onClick={openPalette}
        aria-label={t("palette.open")}
        className="mt-1 mb-3 flex h-9 items-center gap-2 rounded-lg border border-sidebar-border bg-card px-2.5 text-sm text-muted-foreground transition-colors duration-(--motion-fast) outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:justify-center dark:bg-sidebar-accent"
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="max-lg:hidden">{t("palette.short")}</span>
        <kbd className="ml-auto font-sans text-xs text-muted-foreground max-lg:hidden">Ctrl K</kbd>
      </button>

      <nav aria-label={t("app.nav")} className="grid gap-4">
        {SIDEBAR.map((group, i) => (
          <div key={i} className={cn("grid gap-0.5", i > 0 && "border-t border-sidebar-border pt-4")}>
            {group.map((item) => (
              <SideLink key={item.href} item={item} on={active(item.href)} />
            ))}
          </div>
        ))}
      </nav>

      <div className="mt-auto grid gap-2">
        {telegram().testMode ? (
          <Badge variant="outline" className="max-lg:hidden">
            {t("app.testMode")}
          </Badge>
        ) : null}
        <AccountButton name={name} />
      </div>
    </aside>
  );
}

function SideLink({ item, on }: { item: NavItem; on: boolean }) {
  const t = useT();
  const locale = useLocale();
  const Icon = item.icon;
  return (
    <Link
      href={localeHref(locale, item.href)}
      aria-current={on ? "page" : undefined}
      title={t(item.label)}
      className={cn(
        "flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:justify-center pointer-coarse:h-11",
        on
          ? "bg-sidebar-accent font-medium text-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
      )}
    >
      <Icon aria-hidden="true" className={cn("size-4.5 shrink-0", on && "text-primary")} />
      <span className="max-lg:sr-only">{t(item.label)}</span>
    </Link>
  );
}

export function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((p) => [...p][0] ?? "")
    .join("");
  return [...letters].slice(0, 2).join("").toUpperCase() || "?";
}

export function AccountAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-tint text-xs font-semibold text-foreground",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/** Who is signed in; opens theme, language and settings. */
function AccountButton({ name }: { name: string }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const { path } = splitLocale(usePathname());
  const { mode, setMode } = useTheme();
  const [anchor, setAnchor] = useState<Element | null>(null);
  const [open, setOpen] = useState(false);

  const actions: Action[] = [
    ...THEME_MODES.map((m) => ({
      key: m,
      label: t(`settings.theme.${m}`),
      icon: THEME_ICONS[m],
      checked: mode === m,
      onSelect: () => setMode(m),
    })),
    ...LOCALES.filter((l) => l !== locale).map((l, i) => ({
      key: l,
      label: localeName(l),
      icon: Languages,
      divide: i === 0,
      onSelect: () => {
        writeStorage(STORAGE_KEYS.locale, l);
        // The same page under app/[locale] in another language, so the cast is safe.
        router.push(localePath(l, path) as Route);
      },
    })),
    {
      key: "settings",
      label: t("app.settings"),
      icon: Settings,
      divide: true,
      onSelect: () => router.push(localeHref(locale, ROUTES.settings)),
    },
  ];

  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          setAnchor(e.currentTarget);
          setOpen(true);
        }}
        className="flex items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent max-lg:justify-center"
      >
        <AccountAvatar name={name} />
        <span className="grid min-w-0 flex-1 max-lg:sr-only">
          <span className="truncate text-sm font-medium">{name}</span>
          <span className="truncate text-xs text-muted-foreground">{t("settings.account")}</span>
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-4 text-muted-foreground max-lg:hidden" />
      </button>
      <ActionMenu
        open={open}
        anchor={anchor}
        onClose={() => setOpen(false)}
        title={t("app.account")}
        actions={actions}
      />
    </>
  );
}
