"use client";

import {
  CloudUpload,
  DatabaseBackup,
  HardDrive,
  Info,
  Loader2,
  LogOut,
  Palette,
  RefreshCw,
  Ticket,
  UserRound,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ScreenHeader } from "@/components/app/screen-header";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { site, THEME_MODES } from "@/config";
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
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n";
import { cn } from "@/lib/utils";

function Section({ icon: Icon, title, children }: { icon: typeof Info; title: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 rounded-2xl border bg-card p-5 shadow-(--shadow-card)">
      <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
        <Icon aria-hidden="true" className="size-5 text-primary" />
        {title}
      </h2>
      {children}
    </section>
  );
}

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
    libraryDb().activity.orderBy("at").reverse().limit(20).toArray(),
  ]);
  return { lastBackupAt: lastBackupAt ?? null, inviteCode: inviteCode ?? null, activity };
}

export function SettingsScreen() {
  const t = useT();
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
  const themeLabel = {
    system: t("settings.themeSystem"),
    light: t("settings.themeLight"),
    dark: t("settings.themeDark"),
  };

  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      <ScreenHeader title={t("settings.title")} />

      <Section icon={UserRound} title={t("settings.account")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium">{name}</p>
            {user?.username ? <p className="text-sm text-muted-foreground">@{user.username}</p> : null}
          </div>
          <Button variant="outline" onClick={() => setSigningOut(true)}>
            <LogOut aria-hidden="true" />
            {t("app.signOut")}
          </Button>
        </div>
      </Section>

      <Section icon={DatabaseBackup} title={t("settings.library")}>
        <p className="text-sm text-muted-foreground">{t("settings.libraryBody")}</p>
        {data.lastBackupAt ? (
          <p className="text-sm">{t("settings.lastIndex", { when: ago(data.lastBackupAt) })}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void run("backup")} disabled={busy !== null}>
            {busy === "backup" ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <DatabaseBackup aria-hidden="true" />
            )}
            {t("settings.backupNow")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => void run("rebuild")}
            disabled={busy !== null}
            title={t("settings.rebuildBody")}
          >
            {busy === "rebuild" ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <RefreshCw aria-hidden="true" />
            )}
            {t("settings.rebuild")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("settings.rebuildBody")}</p>
      </Section>

      <Section icon={Palette} title={t("settings.appearance")}>
        <div className="grid gap-2">
          <p className="text-sm font-medium" id="theme-label">
            {t("settings.theme")}
          </p>
          <div role="group" aria-labelledby="theme-label" className="flex flex-wrap gap-2">
            {THEME_MODES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  "h-(--control-h-sm) rounded-(--control-radius) border px-3 text-sm",
                  mode === m ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted",
                )}
              >
                {themeLabel[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium">{t("settings.language")}</span>
          <LocaleSwitcher />
        </div>
      </Section>

      <Section icon={CloudUpload} title={t("settings.backup")}>
        <BackupPrefs />
      </Section>

      <Section icon={HardDrive} title={t("settings.storage")}>
        {storage ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.storageBody", { size: formatBytes(storage.usage) })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {storage?.persisted ? (
            <p className="text-sm text-success">{t("settings.persisted")}</p>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void navigator.storage.persist().then(readStorage)}
            >
              {t("settings.persist")}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              void clearThumbnailCache()
                .then(readStorage)
                .then(() => toast.success(t("common.done")))
            }
          >
            {t("settings.clearThumbs")}
          </Button>
        </div>
      </Section>

      {data.inviteCode ? (
        <Section icon={Ticket} title={t("settings.invite")}>
          <p className="font-mono text-sm">{t("settings.inviteCode", { code: data.inviteCode })}</p>
        </Section>
      ) : null}

      {isOwner(user?.id) ? <OwnerInvites /> : null}

      <Section icon={Info} title={t("settings.activity")}>
        {data.activity.length ? (
          <ul className="grid gap-2 text-sm">
            {data.activity.map((a) => (
              <li key={a.id ?? a.at} className="flex justify-between gap-3">
                <span className={cn(a.kind === "error" && "text-destructive")}>{activityText(a)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{ago(a.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("settings.noActivity")}</p>
        )}
      </Section>

      <Section icon={Info} title={t("settings.about")}>
        <p className="text-sm text-muted-foreground">{t("brand.unofficial")}</p>
        {site.contact.email ? (
          <p className="text-sm">{t("settings.support", { email: site.contact.email })}</p>
        ) : null}
      </Section>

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
    </div>
  );
}
