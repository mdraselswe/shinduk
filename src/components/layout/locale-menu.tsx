"use client";

import { Languages } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LOCALES, localeName } from "@/config/locale";
import { useLocale, useT } from "@/i18n/client";
import { STORAGE_KEYS, writeStorage } from "@/lib/storage";

/** More than two languages: a menu, loaded only by projects that need it (locale-switcher.tsx). */
export default function LocaleMenu({ hrefFor }: { hrefFor: (locale: string) => Route }) {
  const locale = useLocale();
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon" aria-label={t("locale.switch")}>
            <Languages aria-hidden="true" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-40">
        {LOCALES.map((l) => (
          <DropdownMenuItem
            key={l}
            render={
              <Link
                href={hrefFor(l)}
                hrefLang={l}
                lang={l}
                onClick={() => writeStorage(STORAGE_KEYS.locale, l)}
              />
            }
            aria-current={l === locale ? "true" : undefined}
          >
            {localeName(l)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
