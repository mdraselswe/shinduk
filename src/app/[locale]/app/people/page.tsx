import { Suspense } from "react";
import { PeopleScreen } from "@/features/people";

export default function PeoplePage() {
  return (
    <Suspense>
      <PeopleScreen />
    </Suspense>
  );
}
