"use client";

import { PeopleSettings } from "@/features/people";
import { DatabaseBackup, Eraser, Loader2, LogOut, RefreshCw, ShieldCheck, Ticket } from "lucide-react";
import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ListGroup, ListRow } from "@/components/app/list-group";
import { Screen } from "@/components/app/screen";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { site, THEME_MODES } from "@/config";
import { LOCALES, localeName, localePath, splitLocale } from "@/config/locale";
import { clearThumbnailCache } from "@/features/files";
import {
  backupIndex,
  formatBytes,
  getMeta,
  libraryDb,
  META,
  rebuildLibrary,
  useLive,
  type ActivityEntry,
} from "@/features/library";
import { isOwner, OwnerInvites } from "@/features/invites";
import { currentUser, signOut } from "@/features/session";
import { BackupPrefs } from "@/features/uploader";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useTheme } from "@/hooks/use-theme";
import { useLocale, useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n";
import { STORAGE_KEYS, writeStorage } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { AccountAvatar } from "./sidebar";

/** "scan:Photos" → t("activity.scan", { name: "Photos", count }) */
export function useActivityText(): (a: ActivityEntry) => string {
  const t = useT();
  return (a) => {
    const [key = "", ...rest] = a.text.split(":");
    const name = rest.join(":");
    const full = `activity.${key}` as MessageKey;
    try {
      const text = t(full, { name, count: a.count ?? 0 });
      return text === full ? a.text : text;
    } catch {
      return a.text;
    }
  };
}

async function estimateStorage(): Promise<{ usage: number; persisted: boolean } | null> {
  if (!navigator.storage?.estimate) return null;
  const [estimate, persisted] = await Promise.all([
    navigator.storage.estimate(),
    navigator.storage.persisted?.() ?? false,
  ]);
  return { usage: estimate.usage ?? 0, persisted };
}

async function loadSettings() {
  const [lastBackupAt, inviteCode, activity] = await Promise.all([
    getMeta<number>(META.lastBackupAt),
    getMeta<string>(META.inviteCode),
    libraryDb().activity.orderBy("at").reverse().limit(12).toArray(),
  ]);
  return { lastBackupAt: lastBackupAt ?? null, inviteCode: inviteCode ?? null, activity };
}

export function SettingsScreen() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const { path } = splitLocale(usePathname());
  const ago = useRelativeTime();
  const activityText = useActivityText();
  const user = currentUser();
  const { mode, setMode } = useTheme();
  const { data } = useLive("settings", loadSettings, {
    lastBackupAt: null,
    inviteCode: null,
    activity: [] as ActivityEntry[],
  });
  const [busy, setBusy] = useState<"backup" | "rebuild" | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [erase, setErase] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; persisted: boolean } | null>(null);

  const readStorage = async () => {
    const next = await estimateStorage();
    if (next) setStorage(next);
  };
  useEffect(() => {
    let live = true;
    void estimateStorage().then((next) => live && next && setStorage(next));
    return () => {
      live = false;
    };
  }, []);

  const run = async (kind: "backup" | "rebuild") => {
    setBusy(kind);
    try {
      if (kind === "backup") {
        await backupIndex();
        toast.success(t("settings.backupDone"));
      } else {
        toast.success(t("settings.rebuilt", { count: await rebuildLibrary() }));
      }
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(null);
    }
  };

  const name = user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : "";
  const spinner = <Loader2 aria-hidden="true" className="size-4.5 animate-spin text-muted-foreground" />;

  return (
    <Screen title={t("settings.title")} width="narrow">
      <div className="grid gap-7">
        <ListGroup title={t("settings.account")}>
          <ListRow
            leading={<AccountAvatar name={name} className="size-10 text-sm" />}
            title={<span className="font-medium">{name}</span>}
            {...(user?.username ? { sub: `@${user.username}` } : {})}
            trailing={
              <Button variant="outline" size="sm" onClick={() => setSigningOut(true)}>
                <LogOut aria-hidden="true" />
                {t("app.signOut")}
              </Button>
            }
          />
          {data.inviteCode ? (
            <ListRow
              icon={Ticket}
              title={t("settings.invite")}
              trailing={
                <span className="font-mono text-[0.8125rem] text-muted-foreground">{data.inviteCode}</span>
              }
            />
          ) : null}
        </ListGroup>

        <ListGroup title={t("settings.appearance")}>
          <div className="grid gap-2 px-4 py-3 md:flex md:items-center md:justify-between">
            <p className="text-[0.9375rem] md:text-sm">{t("settings.theme")}</p>
            <Segmented
              label={t("settings.theme")}
              value={mode}
              onChange={setMode}
              className="md:w-72"
              options={THEME_MODES.map((m) => ({ value: m, label: t(`settings.theme.${m}`) }))}
            />
          </div>
          {LOCALES.length > 1 ? (
            <div className="grid gap-2 px-4 py-3 md:flex md:items-center md:justify-between">
              <p className="text-[0.9375rem] md:text-sm">{t("settings.language")}</p>
              <Segmented
                label={t("settings.language")}
                value={locale}
                onChange={(next) => {
                  writeStorage(STORAGE_KEYS.locale, next);
                  // The same page under app/[locale] in another language, so the cast is safe.
                  router.push(localePath(next, path) as Route, { scroll: false });
                }}
                className="md:w-72"
                options={LOCALES.map((l) => ({ value: l, label: localeName(l) }))}
              />
            </div>
          ) : null}
        </ListGroup>

        <ListGroup title={t("settings.backup")}>
          <BackupPrefs />
        </ListGroup>

        <ListGroup title={t("settings.library")} note={t("settings.libraryBody")}>
          <ListRow
            icon={DatabaseBackup}
            title={t("settings.backupNow")}
            sub={
              data.lastBackupAt
                ? t("settings.lastIndex", { when: ago(data.lastBackupAt) })
                : t("overview.never")
            }
            onClick={() => void run("backup")}
            disabled={busy !== null}
            trailing={busy === "backup" ? spinner : null}
          />
          <ListRow
            icon={RefreshCw}
            title={t("settings.rebuild")}
            sub={t("settings.rebuildBody")}
            onClick={() => void run("rebuild")}
            disabled={busy !== null}
            trailing={busy === "rebuild" ? spinner : null}
          />
        </ListGroup>

        <PeopleSettings />

        <ListGroup
          title={t("settings.storage")}
          {...(storage ? { note: t("settings.storageBody", { size: formatBytes(storage.usage) }) } : {})}
        >
          {storage?.persisted ? (
            <ListRow icon={ShieldCheck} title={t("settings.persisted")} />
          ) : (
            <ListRow
              icon={ShieldCheck}
              title={t("settings.persist")}
              onClick={() => void navigator.storage.persist().then(readStorage)}
            />
          )}
          <ListRow
            icon={Eraser}
            title={t("settings.clearThumbs")}
            sub={t("settings.clearThumbsSub")}
            onClick={() =>
              void clearThumbnailCache()
                .then(readStorage)
                .then(() => toast.success(t("settings.cleared")))
            }
          />
        </ListGroup>

        {isOwner(user?.id) ? <OwnerInvites /> : null}

        <ListGroup title={t("settings.activity")}>
          {data.activity.length ? (
            data.activity.map((a) => (
              <div
                key={a.id ?? a.at}
                className="flex min-h-11 items-center justify-between gap-4 px-4 py-2 text-sm"
              >
                <span className={cn("min-w-0 text-pretty", a.kind === "error" && "text-destructive")}>
                  {activityText(a)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground nums">{ago(a.at)}</span>
              </div>
            ))
          ) : (
            <p className="px-4 py-3.5 text-sm text-muted-foreground">{t("settings.noActivity")}</p>
          )}
        </ListGroup>

        <p className="px-1 text-xs text-pretty text-muted-foreground">
          {t("brand.unofficial")}
          {site.contact.email ? ` ${t("settings.support", { email: site.contact.email })}` : ""}
        </p>
      </div>

      <ConfirmDialog
        open={signingOut}
        onOpenChange={setSigningOut}
        title={t("settings.signOutTitle")}
        body={t("settings.signOutBody")}
        confirmLabel={t("app.signOut")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => signOut({ eraseLocal: erase })}
      >
        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox checked={erase} onCheckedChange={(v) => setErase(Boolean(v))} className="mt-0.5" />
          {t("settings.eraseLocal")}
        </label>
      </ConfirmDialog>
    </Screen>
  );
}
