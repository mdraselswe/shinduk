import { ShareTargetRedirect } from "@/features/shell";

/** The service worker answers POSTs here; a plain visit (no service worker yet) goes to Upload. */
export default function ShareTargetPage() {
  return <ShareTargetRedirect />;
}
