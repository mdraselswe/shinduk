import { PhotosScreen } from "@/features/files";
import { PeopleStrip } from "@/features/people";

export default function PhotosPage() {
  return <PhotosScreen people={<PeopleStrip />} />;
}
