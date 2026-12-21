import type { Metadata } from "next";
import { GuestPage } from "@/features/drops";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("guest.title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** A guest's upload folder. The key is in the URL fragment, which never reaches a server. */
export default function GuestUploadPage() {
  return <GuestPage />;
}
