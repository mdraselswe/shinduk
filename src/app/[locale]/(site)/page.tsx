import {
  CalendarDays,
  ChevronDown,
  CopyCheck,
  FolderSync,
  LockKeyhole,
  MonitorSmartphone,
  Share2,
} from "lucide-react";
import { IconTile, toneAt } from "@/components/app/icon-tile";
import type { CSSProperties } from "react";
import { AppPreview } from "@/components/layout/app-preview";
import { PageTransition } from "@/components/motion/page-transition";
import { ButtonLink } from "@/components/ui/button-link";
import { intlLocale } from "@/config/locale";
import { ROUTES } from "@/config/routes";
import { homeContent } from "@/content/home";
import { pickLocale } from "@/i18n";
import { getLocale } from "@/i18n/server";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";

const H2 = "text-[1.75rem] leading-tight font-bold tracking-[-0.035em] text-balance md:text-[2.5rem]";
const ICONS = [FolderSync, CalendarDays, Share2, LockKeyhole, CopyCheck, MonitorSmartphone] as const;

/** Bright and quick: what it does, how it looks, how it works, the questions people ask. */
export default async function HomePage() {
  const locale = await getLocale();
  const c = pickLocale(homeContent, locale);
  return (
    <PageTransition>
      <section className="container-page pt-12 md:pt-16">
        <div className="mx-auto grid max-w-4xl justify-items-center gap-5 text-center">
          <h1 className="order-1 text-[2.375rem] leading-[1.1] font-bold tracking-[-0.045em] text-balance md:text-[4rem] md:leading-[1.04]">
            {c.hero.title}
          </h1>
          <p className="order-2 max-w-2xl text-lg text-pretty text-muted-foreground">{c.hero.body}</p>
          <div className="order-3 mt-2 flex flex-wrap justify-center gap-3 max-sm:w-full max-sm:*:flex-1">
            <ButtonLink href={localeHref(locale, ROUTES.app)} size="lg">
              {c.hero.primaryCta}
            </ButtonLink>
            <ButtonLink href={localeHref(locale, ROUTES.privacy)} size="lg" variant="outline">
              {c.hero.secondaryCta}
            </ButtonLink>
          </div>
          <p className="flex items-center gap-2.5 rounded-full bg-card py-2 pr-4 pl-3 text-[0.8125rem] font-semibold shadow-(--shadow-control)">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-success ring-4 ring-success/20" />
            {c.hero.note}
          </p>
        </div>
        <AppPreview alt={c.hero.previewAlt} className="mt-12 md:mt-14" />
      </section>

      <section className="container-page py-20 md:py-28" aria-labelledby="features-title">
        <h2 id="features-title" className={cn(H2, "text-center")}>
          {c.featuresTitle}
        </h2>
        <dl className="mt-10 grid gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
          {c.features.map((f, i) => (
            <div
              key={f.title}
              className="reveal rounded-3xl bg-card p-6 shadow-(--shadow-card) md:p-7"
              style={{ "--i": i % 3 } as CSSProperties}
            >
              <dt className="grid gap-5 text-lg font-bold tracking-[-0.025em]">
                <IconTile
                  icon={ICONS[i % ICONS.length] ?? FolderSync}
                  tone={toneAt(i)}
                  className="size-13 rounded-xl"
                  iconClassName="size-6"
                />
                {f.title}
              </dt>
              <dd className="mt-1.5 text-[0.9375rem] text-pretty text-muted-foreground">{f.body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="container-page" aria-labelledby="how-title">
        <div className="grid gap-8 rounded-4xl bg-(image:--hero) p-6 py-10 shadow-(--shadow-card) md:gap-10 md:p-14 lg:grid-cols-[1fr_2fr]">
          <h2 id="how-title" className={H2}>
            {c.howTitle}
          </h2>
          <ol className="grid gap-3 sm:grid-cols-2 md:gap-4">
            {c.steps.map((step, index) => (
              <li
                key={step}
                className="grid content-start gap-4 rounded-3xl bg-card p-5 text-[0.9375rem] font-medium text-pretty nums shadow-(--shadow-control) md:p-6"
              >
                <span
                  aria-hidden="true"
                  className="grid size-10 place-items-center rounded-full face font-bold"
                >
                  {new Intl.NumberFormat(intlLocale(locale)).format(index + 1)}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section
        className="container-page grid gap-8 py-20 md:py-28 lg:grid-cols-[1fr_2fr] lg:gap-10"
        aria-labelledby="faq-title"
      >
        <h2 id="faq-title" className={H2}>
          {c.faqTitle}
        </h2>
        <div className="grid gap-3">
          {c.faq.map((item) => (
            <details key={item.q} className="group rounded-3xl bg-card px-5 shadow-(--shadow-card) md:px-6">
              <summary className="flex min-h-17 cursor-pointer list-none items-center justify-between gap-4 rounded-2xl py-3 font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                {item.q}
                <ChevronDown
                  aria-hidden="true"
                  className="size-4.5 shrink-0 text-muted-foreground transition-transform duration-(--motion-fast) group-open:rotate-180"
                />
              </summary>
              <p className="max-w-2xl pb-5 text-pretty text-muted-foreground">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="container-page pb-16 md:pb-24">
        <div className="grid gap-6 rounded-4xl bg-(image:--hero) p-7 py-10 shadow-(--shadow-card) md:grid-cols-[1fr_auto] md:items-center md:p-14">
          <div className="grid gap-2">
            <h2 className={H2}>{c.final.title}</h2>
            <p className="text-muted-foreground">{c.final.body}</p>
          </div>
          <ButtonLink href={localeHref(locale, ROUTES.app)} size="lg">
            {c.hero.primaryCta}
          </ButtonLink>
        </div>
      </section>
    </PageTransition>
  );
}
