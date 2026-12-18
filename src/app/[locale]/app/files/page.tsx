import { Suspense } from "react";
import { AlbumTools } from "@/features/albums";
import { FileListSkeleton, FilesScreen } from "@/features/files";

export default function FilesPage() {
  return (
    <AlbumTools>
      <Suspense fallback={<FileListSkeleton />}>
        <FilesScreen />
      </Suspense>
    </AlbumTools>
  );
}
