import { PageShellSkeleton } from "@/components/layout/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { getT } from "@/i18n/server";

/**
 * Shown while a page in this segment loads. Same shape as PageShell + a few
 * blocks of text. A route whose body looks different gets its own loading.tsx with a
 * skeleton of that body (docs/loading.md).
 */
export default async function Loading() {
  const t = await getT();
  return (
    <PageShellSkeleton label={t("loading.label")}>
      <div className="grid gap-10">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-24 max-w-3xl rounded-md" />
        ))}
      </div>
    </PageShellSkeleton>
  );
}
