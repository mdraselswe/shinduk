import { Suspense } from "react";
import { FileListSkeleton, FilesScreen } from "@/features/files";

export default function FilesPage() {
  return (
    <Suspense fallback={<FileListSkeleton />}>
      <FilesScreen />
    </Suspense>
  );
}
