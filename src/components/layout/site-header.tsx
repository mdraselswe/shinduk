"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { features, site } from "@/config";
import { NAV_LINKS } from "@/config/navigation";
import { ROUTES } from "@/config/routes";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { LocaleSwitcher } from "./locale-switcher";
import { ThemeToggle } from "./theme-toggle";

const isActive = (pathname: string, href: string) => pathname === href || pathname === `${href}/`;

/** The code for menus is a fifth of this page's JavaScript: it comes when the menu is opened. */
const loadMenu = () => import("./site-menu");
/** Without a connection to load it: the links alone. */
const LinksOnly = ({ children }: { children: ReactNode }) => <>{children}</>;
const SiteMenu = lazy(() => loadMenu().catch(() => ({ default: LinksOnly })));

export function SiteHeader() {
  const pathname = usePathname();
  const locale = useLocale();
  const t = useT();

  const links = (className: string) =>
    NAV_LINKS.map((link) => {
      const href = localeHref(locale, link.href);
      return (
        <Link
          key={link.href}
          href={href}
          aria-current={isActive(pathname, href) ? "page" : undefined}
          className={cn(
            className,
            isActive(pathname, href) ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(link.label)}
        </Link>
      );
    });

  const [menu, setMenu] = useState(false);
  const menuButton = (
    <Button
      variant="ghost"
      size="icon"
      className="md:hidden"
      aria-label={t("nav.menu")}
      aria-haspopup="dialog"
      onPointerDown={() => void loadMenu().catch(() => undefined)}
      onClick={() => setMenu(true)}
    >
      <Menu aria-hidden="true" />
    </Button>
  );

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 [view-transition-name:site-header] md:px-6">
      <div className="mx-auto flex h-16 w-full max-w-[70rem] items-center gap-4 rounded-3xl bg-card pr-2.5 pl-3.5 shadow-(--shadow-card)">
        <Link href={localeHref(locale, ROUTES.home)} aria-label={site.name} className="flex rounded-md">
          <Logo name={site.name} />
        </Link>
        <nav
          aria-label={t("nav.main")}
          className="ml-6 hidden items-center gap-6 text-sm font-semibold md:flex"
        >
          {links("transition-colors")}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <ButtonLink href={localeHref(locale, ROUTES.app)} size="sm" className="mr-1 hidden sm:inline-flex">
            {t("nav.openApp")}
          </ButtonLink>
          <LocaleSwitcher />
          {features.themeToggle ? <ThemeToggle /> : null}
          {menu ? (
            <Suspense fallback={menuButton}>
              <SiteMenu>
                <nav aria-label={t("nav.mobile")} className="grid gap-1 p-4">
                  {links("rounded-md px-3 py-2 text-base font-medium")}
                  <ButtonLink href={localeHref(locale, ROUTES.app)} className="mt-2">
                    {t("nav.openApp")}
                  </ButtonLink>
                </nav>
              </SiteMenu>
            </Suspense>
          ) : (
            menuButton
          )}
        </div>
      </div>
    </header>
  );
}
