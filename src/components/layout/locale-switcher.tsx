"use client";

import { Languages } from "lucide-react";
import type { Route } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { LOCALES, localeName, localePath, splitLocale } from "@/config/locale";
import { useLocale, useT } from "@/i18n/client";
import { STORAGE_KEYS, writeStorage } from "@/lib/storage";
import { cn } from "@/lib/utils";

const LocaleMenu = dynamic(() => import("./locale-menu"));

/**
 * Links to the current page in the other languages. Hidden with one language,
 * a single link with two, a menu with more.
 */
export function LocaleSwitcher() {
  const locale = useLocale();
  const t = useT();
  const { path } = splitLocale(usePathname());
  const others = LOCALES.filter((l) => l !== locale);
  // The same page under app/[locale] in another language, so the cast is safe.
  const hrefFor = (l: string) => localePath(l, path) as Route;

  const [only] = others;
  if (!only) return null;

  if (others.length === 1) {
    return (
      <Link
        href={hrefFor(only)}
        hrefLang={only}
        lang={only}
        onClick={() => writeStorage(STORAGE_KEYS.locale, only)}
        aria-label={`${t("locale.switch")}: ${localeName(only)}`}
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "gap-1.5")}
      >
        <Languages aria-hidden="true" />
        {localeName(only)}
      </Link>
    );
  }

  return <LocaleMenu hrefFor={hrefFor} />;
}
