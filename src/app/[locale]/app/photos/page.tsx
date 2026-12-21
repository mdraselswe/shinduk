import { AlbumTools } from "@/features/albums";
import { PhotosScreen } from "@/features/files";
import { PeopleStrip } from "@/features/people";
import { VaultTools } from "@/features/vault";

export default function PhotosPage() {
  return (
    <AlbumTools>
      <VaultTools>
        <PhotosScreen people={<PeopleStrip />} />
      </VaultTools>
    </AlbumTools>
  );
}
