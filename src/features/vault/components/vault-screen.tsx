"use client";

import {
  Check,
  Copy,
  Download,
  Ellipsis,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LockKeyhole,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { Screen } from "@/components/app/screen";
import { ActionMenu, type Action } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  FileList,
  FileListSkeleton,
  FileViewer,
  SelectionBar,
  SortButton,
  sortFiles,
  useFileActions,
  useFileMenu,
  useSelection,
  useSelectionKeys,
  useSort,
  useViewMode,
  ViewToggle,
  usePages,
} from "@/features/files";
import { libraryDb, syncFromOtherDevices, useLive, type FileEntry } from "@/features/library";
import { ensureDeviceSource, queuePickedFiles, uploadEngine } from "@/features/uploader";
import { notInVault } from "../move-to-vault";
import { useT } from "@/i18n/client";
import { telegram } from "@/infrastructure/telegram";
import { openFilePicker } from "@/lib/file-picker";
import { cn } from "@/lib/utils";
import { MIN_PASSWORD, passwordStrength } from "../vault-keys";
import {
  changeVaultPassword,
  isVaultUnlocked,
  lockVault,
  newRecoveryKey,
  setupVault,
  severalVaults,
  unlockVault,
  vaultAnywhere,
  vaultExists,
  vaultStore,
} from "../vault-store";

/** Read from the store's snapshot: a bare isVaultUnlocked() call would be cached by the React Compiler. */
function useUnlocked(): boolean {
  return useSyncExternalStore(vaultStore.subscribe, isVaultUnlocked, () => false);
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto mt-2 grid w-full max-w-md gap-6 rounded-3xl bg-card p-6 shadow-(--shadow-card) md:mt-8 md:p-9">
      {children}
    </div>
  );
}

function PasswordFields({
  password,
  setPassword,
  again,
  setAgain,
  showErrors,
}: {
  password: string;
  setPassword: (v: string) => void;
  again: string;
  setAgain: (v: string) => void;
  showErrors: boolean;
}) {
  const t = useT();
  const strength = passwordStrength(password);
  const short = password.length < MIN_PASSWORD;
  const mismatch = again.length > 0 && again !== password;
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="vault-pw">{t("vault.password")}</Label>
        <Input
          id="vault-pw"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby="vault-pw-strength"
          required
        />
        <div id="vault-pw-strength" className="grid gap-1.5">
          <div className="grid grid-cols-4 gap-1" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <span
                key={n}
                className={cn(
                  "h-1.5 rounded-full bg-muted transition-colors duration-(--motion-fast)",
                  password &&
                    strength >= n &&
                    (strength <= 1 ? "bg-destructive" : strength === 2 ? "bg-warning" : "bg-success"),
                )}
              />
            ))}
          </div>
          {password ? (
            <p className="text-xs text-muted-foreground">
              {t("vault.strength", { level: t(`vault.strength${String(strength) as "0"}`) })}
            </p>
          ) : null}
          {showErrors && short ? <p className="text-xs text-destructive">{t("vault.short")}</p> : null}
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="vault-pw2">{t("vault.passwordAgain")}</Label>
        <Input
          id="vault-pw2"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          aria-invalid={mismatch || undefined}
          required
        />
        {mismatch ? <p className="text-xs text-destructive">{t("vault.mismatch")}</p> : null}
      </div>
    </>
  );
}

function RecoveryKeyView({ code, onDone }: { code: string; onDone: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [toTelegram, setToTelegram] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    setBusy(true);
    try {
      if (toTelegram) await telegram().sendText("me", t("vault.recoveryMessage", { code }));
      onDone();
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    const blob = new Blob([t("vault.recoveryMessage", { code })], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "shinduk-recovery-key.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <>
      <div className="grid gap-2">
        <h2 className="flex items-center gap-2 text-2xl font-bold tracking-[-0.03em]">
          {t("vault.recoveryTitle")}
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">{t("vault.recoveryBody")}</p>
      </div>
      <output
        aria-label={t("vault.recoveryKey")}
        className="block rounded-2xl bg-tint p-5 text-center font-mono text-lg font-semibold tracking-wider select-all"
      >
        {code.split("-").map((group, i) => (
          <Fragment key={i}>
            {i ? <wbr /> : null}
            <span className="whitespace-nowrap">{i ? `-${group}` : group}</span>
          </Fragment>
        ))}
      </output>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard.writeText(code);
            setCopied(true);
          }}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? t("vault.copied") : t("vault.copy")}
        </Button>
        <Button variant="outline" size="sm" onClick={download}>
          <Download aria-hidden="true" />
          {t("vault.downloadKey")}
        </Button>
      </div>
      <div className="grid gap-3">
        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox
            checked={toTelegram}
            onCheckedChange={(v) => setToTelegram(Boolean(v))}
            className="mt-0.5"
          />
          <span>
            {t("vault.saveToTelegram")}
            <span className="block text-xs text-muted-foreground">{t("vault.saveToTelegramWarn")}</span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 text-sm font-medium">
          <Checkbox checked={saved} onCheckedChange={(v) => setSaved(Boolean(v))} className="mt-0.5" />
          {t("vault.savedConfirm")}
        </label>
      </div>
      <Button size="lg" disabled={!saved || busy} onClick={() => void finish()}>
        {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        {t("vault.done")}
      </Button>
    </>
  );
}

function SetupFlow({ onCreated }: { onCreated: (code: string) => void }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (password.length < MIN_PASSWORD || password !== again || passwordStrength(password) === 0) return;
    setBusy(true);
    try {
      // A vault set up on another device: use that one, never a second, separate vault.
      const there = await vaultAnywhere().catch((error: unknown) => {
        console.warn("Looking for a vault failed:", error);
        return null;
      });
      if (there === null) {
        toast.error(t("vault.checkFailed"), { duration: 15_000 });
        return;
      }
      if (there) {
        toast.info(t("vault.foundElsewhere"), { duration: 15_000 });
        return;
      }
      const code = await setupVault(password);
      onCreated(code);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel>
      <div className="grid justify-items-center gap-3 text-center">
        <span className="mb-1 grid size-18 place-items-center rounded-3xl face">
          <ShieldCheck aria-hidden="true" className="size-8" />
        </span>
        <h2 className="text-2xl font-bold tracking-[-0.03em]">{t("vault.setupTitle")}</h2>
        <p className="text-sm text-pretty text-muted-foreground">{t("vault.setupBody")}</p>
      </div>
      <form onSubmit={(e) => void submit(e)} className="grid gap-4">
        <PasswordFields
          password={password}
          setPassword={setPassword}
          again={again}
          setAgain={setAgain}
          showErrors={tried}
        />
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {busy ? t("vault.creating") : t("vault.create")}
        </Button>
      </form>
    </Panel>
  );
}

function UnlockFlow() {
  const t = useT();
  const [mode, setMode] = useState<"password" | "recovery" | "reset">("password");
  const [value, setValue] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await unlockVault(mode === "password" ? { password: value } : { recovery: value });
      uploadEngine.kick();
      void uploadEngine.retryFailed();
      if (mode === "recovery") setMode("reset");
    } catch {
      setError(mode === "password" ? t("vault.wrongPassword") : t("vault.wrongRecovery"));
    } finally {
      setBusy(false);
    }
  };
  const reset = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD || password !== again) return;
    setBusy(true);
    try {
      await changeVaultPassword(password);
      toast.success(t("vault.passwordChanged"));
    } finally {
      setBusy(false);
    }
  };

  if (mode === "reset") {
    return (
      <Panel>
        <h2 className="text-2xl font-bold tracking-[-0.03em]">{t("vault.newPasswordTitle")}</h2>
        <form onSubmit={(e) => void reset(e)} className="grid gap-4">
          <PasswordFields
            password={password}
            setPassword={setPassword}
            again={again}
            setAgain={setAgain}
            showErrors
          />
          <Button type="submit" disabled={busy}>
            {t("common.save")}
          </Button>
        </form>
      </Panel>
    );
  }

  return (
    <Panel>
      <div className="grid justify-items-center gap-3 text-center">
        <span className="mb-1 grid size-18 place-items-center rounded-3xl face">
          <LockKeyhole aria-hidden="true" className="size-8" />
        </span>
        <h2 className="text-2xl font-bold tracking-[-0.03em]">{t("vault.unlockTitle")}</h2>
      </div>
      <form onSubmit={(e) => void unlock(e)} className="grid gap-3">
        <Label htmlFor="vault-unlock">
          {mode === "password" ? t("vault.password") : t("vault.recoveryKey")}
        </Label>
        <Input
          id="vault-unlock"
          type={mode === "password" ? "password" : "text"}
          autoComplete={mode === "password" ? "current-password" : "off"}
          className={cn(mode === "recovery" && "font-mono tracking-wider")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          autoFocus
          required
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={busy || !value}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Lock aria-hidden="true" />}
          {busy ? t("vault.unlocking") : t("vault.unlock")}
        </Button>
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={() => {
            setMode(mode === "password" ? "recovery" : "password");
            setValue("");
            setError(null);
          }}
        >
          {mode === "password" ? t("vault.forgot") : t("vault.usePassword")}
        </Button>
      </form>
      <p className="text-center text-xs text-muted-foreground">{t("vault.autoLock")}</p>
    </Panel>
  );
}

function VaultFiles() {
  const t = useT();
  const { data, loading } = useLive(
    "vault-files",
    async () => (await libraryDb().files.toArray()).filter((f) => f.vault && !f.trashedAt),
    [],
  );
  const [sort, setSort] = useSort("vault", { key: "recent", reverse: false });
  const items = sortFiles(data, sort);
  const pages = usePages(items);
  const [view, setView] = useViewMode();
  const [viewing, setViewing] = useState<string | null>(null);
  const [more, setMore] = useState<Element | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [rotated, setRotated] = useState<string | null>(null);
  const { data: several } = useLive("several-vaults", severalVaults, false);
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const actions = useFileActions();
  const selection = useSelection(items);

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!files.length) return;
    const source = await ensureDeviceSource("vault", t("upload.source.vault"));
    const count = await queuePickedFiles(source.id, await notInVault(files));
    uploadEngine.kick();
    toast.success(t("upload.queued", { count }));
  };

  const pick = () =>
    openFilePicker(input.current, {
      empty: () => toast.warning(t("upload.pickEmpty"), { duration: Infinity, closeButton: true }),
    });

  const trash = (entries: readonly FileEntry[]) => {
    actions.trash(entries);
    selection.clear();
  };
  useSelectionKeys(selection, trash);
  const act = (entries: readonly FileEntry[]): Action[] => [
    { key: "share", label: t("files.share"), icon: Share2, onSelect: () => actions.share(entries) },
    {
      key: "download",
      label: t("files.download"),
      icon: Download,
      onSelect: () => actions.download(entries),
    },
  ];
  const remove = (entries: readonly FileEntry[], label: string): Action => ({
    key: "trash",
    label,
    icon: Trash2,
    destructive: true,
    divide: true,
    onSelect: () => trash(entries),
  });
  const entryActions = (entry: FileEntry): Action[] => [
    ...act([entry]),
    { key: "info", label: t("files.info"), icon: Info, onSelect: () => actions.info(entry) },
    remove([entry], t("files.trash")),
  ];
  const menu = useFileMenu(entryActions, (entry) => selection.toggle(entry.id));

  return (
    <Screen
      title={t("vault.title")}
      sub={t("vault.sub")}
      actions={
        <>
          <div className="hidden rounded-(--control-radius) bg-card shadow-(--shadow-control) md:block">
            <ViewToggle view={view} onChange={setView} />
          </div>
          {/* Not by name: the names are encrypted. */}
          <SortButton keys={["recent", "date", "size"]} sort={sort} onSort={setSort} />
          <Button
            variant="outline"
            size="icon"
            aria-label={t("common.more")}
            aria-haspopup="menu"
            onClick={(e) => {
              setMore(e.currentTarget);
              setMoreOpen(true);
            }}
          >
            <Ellipsis aria-hidden="true" className="size-5" />
          </Button>
          <Button variant="outline" onClick={lockVault}>
            <Lock aria-hidden="true" />
            {t("vault.lock")}
          </Button>
          <Button onClick={pick} className="max-md:hidden">
            <Plus aria-hidden="true" />
            {t("vault.add")}
          </Button>
        </>
      }
    >
      <input ref={input} type="file" multiple hidden onChange={(e) => void add(e)} />
      <Button size="lg" onClick={pick} className="mb-5 w-full md:hidden">
        <Plus aria-hidden="true" />
        {t("vault.add")}
      </Button>

      {loading ? (
        <FileListSkeleton view={view} count={6} />
      ) : items.length === 0 ? (
        <EmptyState
          art={<LockKeyhole aria-hidden="true" className="size-16 text-primary" />}
          title={t("vault.empty")}
          body={t("vault.emptyBody")}
          className="max-md:py-10"
        />
      ) : (
        <>
          <FileList
            items={pages.shown}
            view={view}
            selection={selection}
            onOpen={(entry) => setViewing(entry.id)}
            onMenu={menu.open}
          />
          {pages.more}
        </>
      )}
      <p className="mt-6 text-xs text-muted-foreground">{t("vault.autoLock")}</p>
      {several ? <p className="mt-2 text-xs text-muted-foreground">{t("vault.several")}</p> : null}

      <ActionMenu
        open={moreOpen}
        anchor={more}
        onClose={() => setMoreOpen(false)}
        title={t("vault.title")}
        actions={[
          {
            key: "password",
            label: t("vault.changePassword"),
            icon: KeyRound,
            onSelect: () => setChanging(true),
          },
          {
            key: "recovery",
            label: t("vault.newRecovery"),
            icon: RefreshCw,
            onSelect: () =>
              confirm.ask({
                title: t("vault.newRecoveryTitle"),
                body: t("vault.newRecoveryBody"),
                confirmLabel: t("vault.newRecoveryYes"),
                destructive: true,
                onConfirm: () => newRecoveryKey().then(setRotated),
              }),
          },
        ]}
      />
      <SelectionBar
        selection={selection}
        actions={[...act(selection.entries), remove(selection.entries, t("files.trashShort"))]}
      />
      {menu.menu}
      <FileViewer
        items={items}
        viewing={viewing}
        onView={setViewing}
        toolsFor={entryActions}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
      {confirm.dialog}
      <ChangePasswordDialog open={changing} onOpenChange={setChanging} />
      <Dialog open={rotated !== null} onOpenChange={(o) => !o && setRotated(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="sr-only">{t("vault.newRecovery")}</DialogTitle>
            <DialogDescription className="sr-only">{t("vault.newRecoveryBody")}</DialogDescription>
          </DialogHeader>
          {rotated ? <RecoveryKeyView code={rotated} onDone={() => setRotated(null)} /> : null}
        </DialogContent>
      </Dialog>
    </Screen>
  );
}

function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD || password !== again) return;
    setBusy(true);
    try {
      await changeVaultPassword(password);
      toast.success(t("vault.passwordChanged"));
      onOpenChange(false);
      setPassword("");
      setAgain("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("vault.changePassword")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <PasswordFields
            password={password}
            setPassword={setPassword}
            again={again}
            setAgain={setAgain}
            showErrors
          />
          <Button type="submit" disabled={busy}>
            {t("common.save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VaultScreen() {
  const t = useT();
  const unlocked = useUnlocked();
  const { data: exists, loading } = useLive("vault-exists", vaultExists, false);
  // No vault here yet: one made on another device shows up as "unlock" once its backup is merged.
  const noVault = !loading && !exists;
  useEffect(() => {
    if (noVault) void syncFromOtherDevices().catch(() => 0);
  }, [noVault]);
  const [created, setCreated] = useState<string | null>(null);
  if (!loading && exists && unlocked && !created) return <VaultFiles />;
  return (
    <Screen title={t("vault.title")} {...(loading || (exists && !created) ? {} : { sub: t("vault.sub") })}>
      {loading ? (
        <div role="status" className="grid place-items-center py-24">
          <Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
          <span className="sr-only">{t("app.loading")}</span>
        </div>
      ) : created ? (
        <Panel>
          <RecoveryKeyView code={created} onDone={() => setCreated(null)} />
        </Panel>
      ) : exists ? (
        <UnlockFlow />
      ) : (
        <SetupFlow onCreated={setCreated} />
      )}
    </Screen>
  );
}
