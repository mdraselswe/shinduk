import { ShieldCheck } from "lucide-react";
import { PageShell } from "@/components/layout/page-shell";
import { site } from "@/config";
import { ROUTES } from "@/config/routes";
import { privacyContent } from "@/content/privacy";
import { pickLocale } from "@/i18n";
import { getLocale, getT } from "@/i18n/server";
import { pageMetadata } from "@/lib/metadata";

export async function generateMetadata() {
  const t = await getT();
  return pageMetadata(t("privacy.title"), t("privacy.sub"), ROUTES.privacy, await getLocale());
}

export default async function PrivacyPage() {
  const t = await getT();
  const { sections } = pickLocale(privacyContent, await getLocale());
  return (
    <PageShell title={t("privacy.title")} sub={t("privacy.sub")}>
      <div className="grid max-w-3xl gap-6">
        {sections.map((section) => (
          <section key={section.title} className="rounded-xl border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="mb-3 flex items-center gap-2 font-heading text-xl font-semibold">
              <ShieldCheck aria-hidden="true" className="size-5 text-primary" />
              {section.title}
            </h2>
            <ul className="grid list-disc gap-2 pl-5 text-pretty text-muted-foreground">
              {section.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </section>
        ))}
        {site.contact.email ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.support", { email: site.contact.email })}
          </p>
        ) : null}
      </div>
    </PageShell>
  );
}
