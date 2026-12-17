import { Suspense } from "react";
import { UploadScreen } from "@/features/uploader";

export default function UploadPage() {
  return (
    <Suspense>
      <UploadScreen />
    </Suspense>
  );
}
