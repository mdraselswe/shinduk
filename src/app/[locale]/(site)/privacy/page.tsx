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
      <div className="grid">
        {sections.map((section) => (
          <section key={section.title} className="grid gap-3 border-t py-8 lg:grid-cols-[1fr_2fr] lg:gap-10">
            <h2 className="text-lg font-semibold tracking-[-0.01em]">{section.title}</h2>
            <ul className="grid max-w-2xl gap-3 text-pretty text-muted-foreground">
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
