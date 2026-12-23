import { Suspense } from "react";
import { AlbumsScreen } from "@/features/albums";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.albums");

export default function AlbumsPage() {
  return (
    <Suspense>
      <AlbumsScreen />
    </Suspense>
  );
}
