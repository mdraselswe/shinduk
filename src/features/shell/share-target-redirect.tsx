"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ROUTES } from "@/config/routes";
import { useLocale } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";

export function ShareTargetRedirect() {
  const router = useRouter();
  const locale = useLocale();
  useEffect(() => router.replace(localeHref(locale, ROUTES.upload)), [router, locale]);
  return null;
}
