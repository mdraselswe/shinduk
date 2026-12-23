import { TrashScreen } from "@/features/files";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.trash");

export default function TrashPage() {
  return <TrashScreen />;
}
