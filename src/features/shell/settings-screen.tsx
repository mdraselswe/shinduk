"use client";

import { AppLockSettings } from "@/features/app-lock";
import { BackupCheck } from "@/features/backup-check";
import { PeopleSettings } from "@/features/people";
import { DatabaseBackup, Eraser, Loader2, LogOut, RefreshCw, ShieldCheck, Ticket } from "lucide-react";
import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirm } from "@/components/app/confirm-dialog";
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
import { STORAGE_KEYS, writeStorage } from "@/lib/storage";
import { ActivityList } from "./activity";
import { AccountAvatar } from "./sidebar";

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
  const user = currentUser();
  const { mode, setMode } = useTheme();
  const { data } = useLive(
    "settings",
    loadSettings,
    {
      lastBackupAt: null,
      inviteCode: null,
      activity: [] as ActivityEntry[],
    },
    { keep: true },
  );
  const [busy, setBusy] = useState<"backup" | "rebuild" | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const confirm = useConfirm();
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
        await backupIndex({ whole: true });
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
    <Screen title={t("settings.title")} width="wide">
      <div className="gap-7 pb-4 *:mb-8 *:break-inside-avoid xl:columns-2">
        <ListGroup title={t("settings.account")}>
          <ListRow
            leading={<AccountAvatar name={name} className="size-12 text-base" />}
            title={<span className="text-base font-bold">{name}</span>}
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
              tone={3}
              title={t("settings.invite")}
              trailing={
                <span className="font-mono text-[0.8125rem] text-muted-foreground">{data.inviteCode}</span>
              }
            />
          ) : null}
        </ListGroup>

        <ListGroup title={t("settings.appearance")}>
          <div className="grid gap-2.5 px-4 py-3.5 md:flex md:items-center md:justify-between md:px-5">
            <p className="text-[0.9375rem] font-medium md:text-sm">{t("settings.theme")}</p>
            <Segmented
              label={t("settings.theme")}
              value={mode}
              onChange={setMode}
              className="md:w-80"
              options={THEME_MODES.map((m) => ({ value: m, label: t(`settings.theme.${m}`) }))}
            />
          </div>
          {LOCALES.length > 1 ? (
            <div className="grid gap-2.5 px-4 py-3.5 md:flex md:items-center md:justify-between md:px-5">
              <p className="text-[0.9375rem] font-medium md:text-sm">{t("settings.language")}</p>
              <Segmented
                label={t("settings.language")}
                value={locale}
                onChange={(next) => {
                  writeStorage(STORAGE_KEYS.locale, next);
                  // The same page under app/[locale] in another language, so the cast is safe.
                  router.push(localePath(next, path) as Route, { scroll: false });
                }}
                className="md:w-80"
                options={LOCALES.map((l) => ({ value: l, label: localeName(l) }))}
              />
            </div>
          ) : null}
        </ListGroup>

        <AppLockSettings />

        <ListGroup title={t("settings.backup")}>
          <BackupPrefs />
        </ListGroup>

        <ListGroup title={t("settings.library")} note={t("settings.libraryBody")}>
          <ListRow
            icon={DatabaseBackup}
            tone={1}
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
          <BackupCheck />
          <ListRow
            icon={RefreshCw}
            tone={2}
            title={t("settings.rebuild")}
            sub={t("settings.rebuildBody")}
            onClick={() =>
              confirm.ask({
                title: t("settings.rebuildTitle"),
                body: t("settings.rebuildConfirm"),
                confirmLabel: t("settings.rebuildYes"),
                onConfirm: () => void run("rebuild"),
              })
            }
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
            <ListRow icon={ShieldCheck} tone={1} title={t("settings.persisted")} />
          ) : (
            <ListRow
              icon={ShieldCheck}
              tone={1}
              title={t("settings.persist")}
              onClick={() => void navigator.storage.persist().then(readStorage)}
            />
          )}
          <ListRow
            icon={Eraser}
            tone={5}
            title={t("settings.clearThumbs")}
            sub={t("settings.clearThumbsSub")}
            onClick={() =>
              confirm.ask({
                title: t("settings.clearThumbsTitle"),
                body: t("settings.clearThumbsBody"),
                confirmLabel: t("settings.clearThumbsYes"),
                onConfirm: async () => {
                  await clearThumbnailCache();
                  await readStorage();
                  toast.success(t("settings.cleared"));
                },
              })
            }
          />
        </ListGroup>

        {isOwner(user?.id) ? <OwnerInvites /> : null}

        <ListGroup title={t("settings.activity")}>
          <div className="p-5">
            <ActivityList entries={data.activity} />
          </div>
        </ListGroup>

        <p className="px-1 text-xs text-pretty text-muted-foreground">
          {t("brand.unofficial")}
          {site.contact.email ? ` ${t("settings.support", { email: site.contact.email })}` : ""}
        </p>
      </div>

      {confirm.dialog}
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
