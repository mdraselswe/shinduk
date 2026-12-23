import { VaultScreen } from "@/features/vault";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.vault");

export default function VaultPage() {
  return <VaultScreen />;
}
