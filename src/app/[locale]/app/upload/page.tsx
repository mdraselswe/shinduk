import { Suspense } from "react";
import { UploadScreen } from "@/features/uploader";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.upload");

export default function UploadPage() {
  return (
    <Suspense>
      <UploadScreen />
    </Suspense>
  );
}
