import { SettingsScreen } from "@/features/shell";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.settings");

export default function SettingsPage() {
  return <SettingsScreen />;
}
