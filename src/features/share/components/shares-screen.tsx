"use client";

import { Check, Copy, Link2, LockKeyhole, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ScreenHeader } from "@/components/app/screen-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, libraryDb, useLive, type ShareEntry } from "@/features/library";
import { useNow } from "@/hooks/use-relative-time";
import { useFormatter, useT } from "@/i18n/client";
import { revokeShare } from "../create-share";

export function SharesScreen() {
  const t = useT();
  const fmt = useFormatter();
  const { data, loading } = useLive(
    "shares",
    () => libraryDb().shares.orderBy("createdAt").reverse().toArray(),
    [] as ShareEntry[],
  );
  const [revoking, setRevoking] = useState<ShareEntry | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const now = useNow();

  const copy = async (share: ShareEntry) => {
    await navigator.clipboard.writeText(share.url);
    setCopied(share.id);
    toast.success(t("share.copied"));
    setTimeout(() => setCopied(null), 2000);
  };

  const revoke = async () => {
    if (!revoking) return;
    try {
      await revokeShare(revoking);
      toast.success(t("shares.revoked"));
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    }
  };

  return (
    <div className="mx-auto max-w-4xl">
      <ScreenHeader title={t("shares.title")} sub={t("shares.sub")} />
      {loading ? (
        <ul role="status" aria-label={t("app.loading")} className="divide-y rounded-xl border bg-card">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-3 p-4">
              <Skeleton className="size-10 rounded-lg" />
              <div className="grid flex-1 gap-1.5">
                <Skeleton className="h-[1lh] w-1/2 text-sm" />
                <Skeleton className="h-[1lh] w-1/3 text-xs" />
              </div>
            </li>
          ))}
        </ul>
      ) : data.length === 0 ? (
        <p className="rounded-xl border border-dashed p-12 text-center text-muted-foreground">
          {t("shares.empty")}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.map((s) => {
            const expired = s.expiresAt < now;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 p-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Link2 aria-hidden="true" className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate font-medium">
                    <span className="truncate">{s.name}</span>
                    {s.hasPassword ? (
                      <LockKeyhole
                        aria-label={t("share.password")}
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(s.size)} · {fmt.date(s.createdAt)}
                  </p>
                </div>
                {expired ? (
                  <Badge variant="outline">{t("shares.expired")}</Badge>
                ) : (
                  <Badge variant="secondary">{t("shares.active", { date: fmt.date(s.expiresAt) })}</Badge>
                )}
                <div className="flex gap-1">
                  {!expired ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${t("share.copy")}: ${s.name}`}
                      onClick={() => void copy(s)}
                    >
                      {copied === s.id ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${t("shares.revoke")}: ${s.name}`}
                    onClick={() => setRevoking(s)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t("shares.revokeTitle")}
        body={t("shares.revokeBody")}
        confirmLabel={t("shares.revoke")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={revoke}
      />
    </div>
  );
}
