import { OverviewScreen } from "@/features/shell";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.home");

export default function AppHome() {
  return <OverviewScreen />;
}
