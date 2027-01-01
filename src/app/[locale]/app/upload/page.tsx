import { Suspense } from "react";
import { ScanRow } from "@/features/scan";
import { UploadScreen } from "@/features/uploader";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.upload");

export default function UploadPage() {
  return (
    <Suspense>
      <UploadScreen scan={<ScanRow />} />
    </Suspense>
  );
}
