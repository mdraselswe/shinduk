import { AlbumTools } from "@/features/albums";
import { PhotosScreen } from "@/features/files";
import { PeopleStrip } from "@/features/people";

export default function PhotosPage() {
  return (
    <AlbumTools>
      <PhotosScreen people={<PeopleStrip />} />
    </AlbumTools>
  );
}
