import type { CSSProperties } from "react";
import {
  CalendarDays,
  Check,
  Copy,
  FolderSync,
  LockKeyhole,
  RotateCcw,
  Share2,
  type LucideIcon,
} from "lucide-react";
import { ChestScene } from "@/components/illustrations/chest-scene";
import { PageTransition } from "@/components/motion/page-transition";
import { Spotlight } from "@/components/motion/spotlight";
import { ButtonLink } from "@/components/ui/button-link";
import { ROUTES } from "@/config/routes";
import { homeContent, type FeatureIcon } from "@/content/home";
import { pickLocale } from "@/i18n";
import { getLocale } from "@/i18n/server";
import { localeHref } from "@/lib/locale-href";

const ICONS: Record<FeatureIcon, LucideIcon> = {
  folder: FolderSync,
  timeline: CalendarDays,
  share: Share2,
  vault: LockKeyhole,
  copy: Copy,
  restore: RotateCcw,
};

export default async function HomePage() {
  const locale = await getLocale();
  const c = pickLocale(homeContent, locale);
  return (
    <PageTransition>
      <section className="container-page grid items-center gap-10 py-16 md:grid-cols-[1.15fr_1fr] md:py-28">
        <div className="grid gap-6">
          <p className="w-fit rounded-full border border-highlight/40 bg-highlight/10 px-3 py-1 text-xs font-medium text-foreground">
            {c.hero.eyebrow}
          </p>
          <h1 className="max-w-2xl font-heading text-4xl font-semibold tracking-tight text-balance md:text-6xl">
            {c.hero.title}
          </h1>
          <p className="max-w-xl text-lg text-pretty text-muted-foreground">{c.hero.body}</p>
          <div className="flex flex-wrap gap-3">
            <ButtonLink href={localeHref(locale, ROUTES.app)} size="lg">
              {c.hero.primaryCta}
            </ButtonLink>
            <ButtonLink href={localeHref(locale, ROUTES.privacy)} size="lg" variant="outline">
              {c.hero.secondaryCta}
            </ButtonLink>
          </div>
          <ul className="grid gap-2 text-sm text-muted-foreground">
            {c.trust.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <ChestScene className="mx-auto w-full max-w-md" />
      </section>

      <section className="container-page pb-20" aria-labelledby="features-title">
        <h2 id="features-title" className="mb-8 font-heading text-3xl font-semibold tracking-tight">
          {c.featuresTitle}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {c.features.map((f, index) => {
            const Icon = ICONS[f.icon];
            return (
              <li key={f.title} className="reveal" style={{ "--i": index } as CSSProperties}>
                <Spotlight className="h-full rounded-xl border bg-card p-6 shadow-(--shadow-card)">
                  <span className="mb-4 inline-flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <h3 className="mb-2 font-heading text-lg font-semibold">{f.title}</h3>
                  <p className="text-sm text-pretty text-muted-foreground">{f.body}</p>
                </Spotlight>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="border-y bg-muted/40 py-20" aria-labelledby="how-title">
        <div className="container-page">
          <h2 id="how-title" className="mb-10 font-heading text-3xl font-semibold tracking-tight">
            {c.howTitle}
          </h2>
          <ol className="grid gap-6 md:grid-cols-4">
            {c.steps.map((step, index) => (
              <li key={step} className="grid reveal gap-3" style={{ "--i": index } as CSSProperties}>
                <span className="inline-flex size-9 items-center justify-center rounded-full bg-primary font-heading text-sm font-semibold text-primary-foreground">
                  {index + 1}
                </span>
                <p className="text-pretty">{step}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="container-page py-20" aria-labelledby="faq-title">
        <h2 id="faq-title" className="mb-8 font-heading text-3xl font-semibold tracking-tight">
          {c.faqTitle}
        </h2>
        <div className="grid max-w-3xl gap-3">
          {c.faq.map((item) => (
            <details key={item.q} className="group rounded-xl border bg-card p-5 shadow-(--shadow-card)">
              <summary className="cursor-pointer list-none font-medium marker:hidden">
                <span className="flex items-center justify-between gap-4">
                  {item.q}
                  <span
                    aria-hidden="true"
                    className="text-muted-foreground transition-transform duration-(--motion-base) group-open:rotate-45"
                  >
                    +
                  </span>
                </span>
              </summary>
              <p className="mt-3 text-pretty text-muted-foreground">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="container-page pb-24">
        <div className="grid gap-4 rounded-2xl bg-primary p-8 text-primary-foreground md:grid-cols-[1fr_auto] md:items-center md:p-12">
          <div className="grid gap-2">
            <h2 className="font-heading text-3xl font-semibold tracking-tight text-balance">
              {c.final.title}
            </h2>
            <p className="opacity-95">{c.final.body}</p>
          </div>
          <ButtonLink href={localeHref(locale, ROUTES.app)} size="lg" variant="secondary">
            {c.hero.primaryCta}
          </ButtonLink>
        </div>
        <p className="mt-6 text-center text-xs text-muted-foreground">{c.disclaimer}</p>
      </section>
    </PageTransition>
  );
}
