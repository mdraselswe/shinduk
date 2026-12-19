"use client";

import { Copy, Ellipsis, Link2, LockKeyhole, Share2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { IconTile } from "@/components/app/icon-tile";
import { ListGroup } from "@/components/app/list-group";
import { Screen } from "@/components/app/screen";
import { ActionMenu, type Action } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, libraryDb, useLive, type ShareEntry } from "@/features/library";
import { useNow } from "@/hooks/use-relative-time";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { revokeShare } from "../create-share";

export function SharesScreen() {
  const t = useT();
  const fmt = useFormatter();
  const { data, loading } = useLive(
    "shares",
    () => libraryDb().shares.orderBy("createdAt").reverse().toArray(),
    [] as ShareEntry[],
    { keep: true },
  );
  const [revoking, setRevoking] = useState<ShareEntry | null>(null);
  const [menu, setMenu] = useState<{ share: ShareEntry; anchor: Element } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const now = useNow();

  const copy = async (share: ShareEntry) => {
    await navigator.clipboard.writeText(share.url);
    toast.success(t("share.copied"));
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

  const expired = (share: ShareEntry) => share.expiresAt < now;
  const actions = (share: ShareEntry): Action[] => [
    ...(expired(share)
      ? []
      : [{ key: "copy", label: t("share.copy"), icon: Copy, onSelect: () => void copy(share) }]),
    ...(!expired(share) && typeof navigator.share === "function"
      ? [
          {
            key: "share",
            label: t("share.shareLink"),
            icon: Share2,
            onSelect: () =>
              void navigator.share({ url: share.url, title: share.name }).catch(() => undefined),
          },
        ]
      : []),
    {
      key: "revoke",
      label: t("shares.revoke"),
      icon: Trash2,
      destructive: true,
      divide: !expired(share),
      onSelect: () => setRevoking(share),
    },
  ];

  return (
    <Screen title={t("shares.title")} width="wide" {...(data.length ? { sub: t("shares.sub") } : {})}>
      {loading ? (
        <ul
          role="status"
          aria-label={t("app.loading")}
          className="divide-y rounded-3xl bg-card shadow-(--shadow-card)"
        >
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-3 p-4">
              <Skeleton className="size-11 rounded-xl" />
              <div className="grid flex-1 gap-1.5">
                <Skeleton className="h-3.5 w-1/2 rounded" />
                <Skeleton className="h-3 w-1/3 rounded" />
              </div>
            </li>
          ))}
        </ul>
      ) : data.length === 0 ? (
        <EmptyState
          art={<Link2 aria-hidden="true" className="size-16 text-primary" />}
          title={t("shares.empty")}
          body={t("shares.emptyBody")}
        />
      ) : (
        <ListGroup>
          {data.map((s) => (
            <div key={s.id} className="flex min-h-20 items-center gap-3.5 py-3 pr-3 pl-4 md:pl-5">
              <IconTile icon={Link2} tone={expired(s) ? "muted" : 2} className="size-11" />
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "flex items-center gap-1.5 text-[0.9375rem] font-semibold md:text-sm",
                    expired(s) && "text-muted-foreground",
                  )}
                >
                  <span className="truncate">{s.name}</span>
                  {s.hasPassword ? (
                    <LockKeyhole
                      role="img"
                      aria-label={t("shares.hasPassword")}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  ) : null}
                </p>
                <p className="truncate text-[0.8125rem] text-muted-foreground nums md:text-xs">
                  {expired(s)
                    ? t("shares.expired")
                    : t("shares.active", { date: fmt.date(s.expiresAt, { dateStyle: "medium" }) })}
                  , {formatBytes(s.size)}
                </p>
              </div>
              {expired(s) ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`${t("share.copy")}: ${s.name}`}
                  onClick={() => void copy(s)}
                  className="max-md:size-9 max-md:px-0"
                >
                  <Copy aria-hidden="true" className="md:hidden" />
                  <span className="max-md:hidden">{t("vault.copy")}</span>
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                aria-label={`${t("common.more")}: ${s.name}`}
                onClick={(e) => {
                  setMenu({ share: s, anchor: e.currentTarget });
                  setMenuOpen(true);
                }}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </div>
          ))}
        </ListGroup>
      )}
      <ActionMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={menu?.anchor ?? null}
        title={menu?.share.name ?? ""}
        actions={menu ? actions(menu.share) : []}
      />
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
    </Screen>
  );
}
