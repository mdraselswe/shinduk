import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";

/** Public pages: the marketing header and footer around the page. */
export default function SiteLayout({ children }: LayoutProps<"/[locale]">) {
  return (
    <div className="glow flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="content" className="flex-1">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
