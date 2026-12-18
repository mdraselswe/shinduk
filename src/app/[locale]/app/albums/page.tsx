import { Suspense } from "react";
import { AlbumsScreen } from "@/features/albums";

export default function AlbumsPage() {
  return (
    <Suspense>
      <AlbumsScreen />
    </Suspense>
  );
}
