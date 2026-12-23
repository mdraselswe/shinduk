import { AlbumTools } from "@/features/albums";
import { PhotosScreen } from "@/features/files";
import { PeopleStrip } from "@/features/people";
import { VaultTools } from "@/features/vault";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.photos");

export default function PhotosPage() {
  return (
    <AlbumTools>
      <VaultTools>
        <PhotosScreen people={<PeopleStrip />} />
      </VaultTools>
    </AlbumTools>
  );
}
