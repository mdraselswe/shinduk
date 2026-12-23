import { SharesScreen } from "@/features/share";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.shares");

export default function SharesPage() {
  return <SharesScreen />;
}
