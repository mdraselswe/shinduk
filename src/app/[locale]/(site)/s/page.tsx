import type { Metadata } from "next";
import { ShareDownload } from "@/features/share";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("dl.title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Public download page. The key is in the URL fragment, which never reaches a server. */
export default function SharePage() {
  return <ShareDownload />;
}
