"use client";

import { ChevronsUpDown, Languages, Monitor, Moon, Search, Settings, Sun } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Logo, LogoTile } from "@/components/brand/logo";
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

/** A card floating at the left: 248px with names from 1024px, an 80px rail of icons from 768px. */
export function Sidebar({ name }: { name: string }) {
  const t = useT();
  const locale = useLocale();
  const active = useActive();
  return (
    <aside className="sticky top-5 my-5 ml-5 no-scrollbar hidden h-[calc(100dvh-2.5rem)] w-20 shrink-0 flex-col overflow-y-auto rounded-3xl bg-sidebar p-3 shadow-(--shadow-card) md:flex lg:w-62">
      <Link
        href={localeHref(locale, ROUTES.app)}
        aria-label={site.name}
        className="flex h-14 shrink-0 items-center rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:justify-center lg:px-2"
      >
        <LogoTile className="lg:hidden" />
        <Logo name={site.name} className="max-lg:hidden" />
      </Link>

      <button
        type="button"
        onClick={openPalette}
        aria-label={t("palette.open")}
        className="mt-2 mb-4 flex h-11 shrink-0 items-center gap-2.5 rounded-(--control-radius) bg-muted px-4 text-sm font-medium text-muted-foreground transition-colors duration-(--motion-fast) outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:mx-auto max-lg:w-11 max-lg:justify-center max-lg:px-0"
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="max-lg:hidden">{t("palette.short")}</span>
        <kbd className="ml-auto rounded-md bg-card px-1.5 py-0.5 font-sans text-[0.6875rem] text-muted-foreground max-lg:hidden">
          Ctrl K
        </kbd>
      </button>

      <nav aria-label={t("app.nav")} className="grid gap-4">
        {SIDEBAR.map((group, i) => (
          <div key={i} className={cn("grid gap-1", i > 0 && "border-t border-sidebar-border pt-4")}>
            {group.map((item) => (
              <SideLink key={item.href} item={item} on={active(item.href)} />
            ))}
          </div>
        ))}
      </nav>

      <div className="mt-auto grid gap-2 pt-4">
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
  // No colour transition: the face appears at once, so a name fading from dark to white would blink on it.
  return (
    <Link
      href={localeHref(locale, item.href)}
      aria-current={on ? "page" : undefined}
      title={t(item.label)}
      className={cn(
        "group/nav flex h-11 items-center gap-3 rounded-xl px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar max-lg:justify-center",
        on ? "face" : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
      )}
    >
      <Icon
        aria-hidden="true"
        className="size-5 shrink-0 transition-[scale] duration-(--motion-base) ease-(--ease-spring) group-hover/nav:scale-110"
      />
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
        "grid size-10 shrink-0 place-items-center rounded-full bg-tone-3 text-xs font-bold text-ink-3",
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
        className="flex items-center gap-2.5 rounded-2xl p-1.5 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent max-lg:justify-center"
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
