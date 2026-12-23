import { Suspense } from "react";
import { PeopleScreen } from "@/features/people";
import { screenMetadata } from "@/lib/metadata";

export const generateMetadata = () => screenMetadata("app.people");

export default function PeoplePage() {
  return (
    <Suspense>
      <PeopleScreen />
    </Suspense>
  );
}
