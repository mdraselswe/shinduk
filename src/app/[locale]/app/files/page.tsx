import { Suspense } from "react";
import { FileGridSkeleton, FilesScreen } from "@/features/files";

export default function FilesPage() {
  return (
    <Suspense fallback={<FileGridSkeleton />}>
      <FilesScreen />
    </Suspense>
  );
}
