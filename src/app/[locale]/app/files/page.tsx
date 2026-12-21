import { Suspense } from "react";
import { AlbumTools } from "@/features/albums";
import { FileListSkeleton, FilesScreen } from "@/features/files";
import { VaultTools } from "@/features/vault";

export default function FilesPage() {
  return (
    <AlbumTools>
      <VaultTools>
        <Suspense fallback={<FileListSkeleton />}>
          <FilesScreen />
        </Suspense>
      </VaultTools>
    </AlbumTools>
  );
}
