import { DropsScreen } from "@/features/drops";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.drops");

export default function DropsPage() {
  return <DropsScreen />;
}
