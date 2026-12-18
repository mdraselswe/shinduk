import { ChevronDown } from "lucide-react";
import { AppPreview } from "@/components/layout/app-preview";
import { PageTransition } from "@/components/motion/page-transition";
import { ButtonLink } from "@/components/ui/button-link";
import { intlLocale } from "@/config/locale";
import { ROUTES } from "@/config/routes";
import { homeContent } from "@/content/home";
import { pickLocale } from "@/i18n";
import { getLocale } from "@/i18n/server";
import { localeHref } from "@/lib/locale-href";

const H2 = "text-2xl font-semibold tracking-[-0.02em] text-balance md:text-3xl";

/** Plain and quick: what it does, how it looks, how it works, the questions people ask. */
export default async function HomePage() {
  const locale = await getLocale();
  const c = pickLocale(homeContent, locale);
  return (
    <PageTransition>
      <section className="container-page pt-12 md:pt-20">
        <div className="grid max-w-3xl gap-5">
          <h1 className="text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.028em] text-balance md:text-[3.5rem] md:leading-[1.06]">
            {c.hero.title}
          </h1>
          <p className="max-w-xl text-lg text-pretty text-muted-foreground">{c.hero.body}</p>
          <div className="mt-2 flex flex-wrap gap-3 max-sm:*:flex-1">
            <ButtonLink href={localeHref(locale, ROUTES.app)} size="lg">
              {c.hero.primaryCta}
            </ButtonLink>
            <ButtonLink href={localeHref(locale, ROUTES.privacy)} size="lg" variant="outline">
              {c.hero.secondaryCta}
            </ButtonLink>
          </div>
          <p className="text-sm text-muted-foreground">{c.hero.note}</p>
        </div>
        <AppPreview alt={c.hero.previewAlt} className="mt-12 md:mt-16" />
      </section>

      <section className="container-page py-20 md:py-28" aria-labelledby="features-title">
        <h2 id="features-title" className={H2}>
          {c.featuresTitle}
        </h2>
        <dl className="mt-10 grid gap-x-12 md:grid-cols-2 lg:grid-cols-3">
          {c.features.map((f) => (
            <div key={f.title} className="border-t py-6">
              <dt className="font-medium">{f.title}</dt>
              <dd className="mt-1.5 text-[0.9375rem] text-pretty text-muted-foreground">{f.body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="border-y bg-sidebar" aria-labelledby="how-title">
        <div className="container-page grid gap-10 py-20 md:py-24 lg:grid-cols-[1fr_2fr]">
          <h2 id="how-title" className={H2}>
            {c.howTitle}
          </h2>
          <ol className="grid gap-6">
            {c.steps.map((step, index) => (
              <li key={step} className="flex gap-5 text-pretty nums">
                <span aria-hidden="true" className="w-5 shrink-0 font-medium text-primary">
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
        <div className="divide-y border-y">
          {c.faq.map((item) => (
            <details key={item.q} className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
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

      <section className="border-t">
        <div className="container-page grid gap-6 py-16 md:grid-cols-[1fr_auto] md:items-center md:py-20">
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
