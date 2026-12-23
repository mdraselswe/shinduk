import { Suspense } from "react";
import { AlbumTools } from "@/features/albums";
import { FileListSkeleton, FilesScreen } from "@/features/files";
import { VaultTools } from "@/features/vault";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.files");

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
