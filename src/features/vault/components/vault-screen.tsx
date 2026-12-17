"use client";

import {
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  LockKeyhole,
  MoreVertical,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { ScreenHeader } from "@/components/app/screen-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  FileGrid,
  FileGridSkeleton,
  FileViewer,
  useFileActions,
  useSelection,
  useViewMode,
  ViewToggle,
} from "@/features/files";
import { libraryDb, useLive } from "@/features/library";
import { ensureDeviceSource, queuePickedFiles, uploadEngine } from "@/features/uploader";
import { useT } from "@/i18n/client";
import { telegram } from "@/infrastructure/telegram";
import { cn } from "@/lib/utils";
import { MIN_PASSWORD, passwordStrength } from "../vault-keys";
import {
  changeVaultPassword,
  isVaultUnlocked,
  lockVault,
  newRecoveryKey,
  setupVault,
  unlockVault,
  vaultExists,
  vaultStore,
} from "../vault-store";

function useUnlocked(): boolean {
  useSyncExternalStore(vaultStore.subscribe, vaultStore.version, vaultStore.serverVersion);
  return isVaultUnlocked();
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-md gap-5 rounded-2xl border bg-card p-5 shadow-(--shadow-card) sm:p-6">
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
                  "h-1 rounded-full bg-muted transition-colors duration-(--motion-fast)",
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
        <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
          <KeyRound aria-hidden="true" className="size-5 text-highlight" />
          {t("vault.recoveryTitle")}
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">{t("vault.recoveryBody")}</p>
      </div>
      <output
        aria-label={t("vault.recoveryKey")}
        className="block rounded-xl border-2 border-dashed border-highlight/60 bg-highlight/10 p-4 text-center font-mono text-lg tracking-wider break-all select-all"
      >
        {code}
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
      const code = await setupVault(password);
      onCreated(code);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel>
      <div className="grid justify-items-center gap-3 text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
          <ShieldCheck aria-hidden="true" className="size-7" />
        </span>
        <h2 className="font-heading text-xl font-semibold">{t("vault.setupTitle")}</h2>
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
        <h2 className="font-heading text-xl font-semibold">{t("vault.newPasswordTitle")}</h2>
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
        <span className="grid size-14 place-items-center rounded-2xl bg-highlight/15">
          <LockKeyhole aria-hidden="true" className="size-7" />
        </span>
        <h2 className="font-heading text-xl font-semibold">{t("vault.unlockTitle")}</h2>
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
    () =>
      libraryDb()
        .files.filter((f) => f.vault && !f.trashedAt)
        .toArray(),
    [],
  );
  const [view, setView] = useViewMode();
  const [viewing, setViewing] = useState<number | null>(null);
  const [changing, setChanging] = useState(false);
  const [rotated, setRotated] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const actions = useFileActions();
  const items = [...data].sort((a, b) => b.uploadedAt - a.uploadedAt);
  const selection = useSelection(items);

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!files.length) return;
    const source = await ensureDeviceSource("vault", t("upload.source.vault"));
    const count = await queuePickedFiles(source.id, files);
    uploadEngine.kick();
    toast.success(t("upload.queued", { count }));
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Button onClick={() => input.current?.click()}>
          <Plus aria-hidden="true" />
          {t("vault.add")}
        </Button>
        <input ref={input} type="file" multiple hidden onChange={(e) => void add(e)} />
        <Button variant="outline" onClick={lockVault}>
          <Lock aria-hidden="true" />
          {t("vault.lock")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon" aria-label={t("common.more")}>
                <MoreVertical aria-hidden="true" />
              </Button>
            }
          />
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem onClick={() => setChanging(true)}>
              <KeyRound aria-hidden="true" />
              {t("vault.changePassword")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void newRecoveryKey().then(setRotated)}>
              <RefreshCw aria-hidden="true" />
              {t("vault.newRecovery")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="ml-auto">
          <ViewToggle view={view} onChange={setView} />
        </div>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">{t("vault.autoLock")}</p>

      {loading ? (
        <FileGridSkeleton view={view} count={6} />
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
          {t("vault.empty")}
        </p>
      ) : (
        <FileGrid
          items={items}
          view={view}
          selected={selection.selected}
          onToggle={selection.toggle}
          onOpen={setViewing}
          actions={{
            download: actions.download,
            share: actions.share,
            info: actions.info,
            trash: actions.trash,
          }}
        />
      )}

      <FileViewer
        items={items}
        index={viewing}
        onIndexChange={setViewing}
        onClose={() => setViewing(null)}
        actions={{
          onDownload: (e) => actions.download([e]),
          onShare: (e) => actions.share([e]),
          onInfo: actions.info,
        }}
      />
      {actions.dialogs}
      <ChangePasswordDialog open={changing} onOpenChange={setChanging} />
      <Dialog open={rotated !== null} onOpenChange={(o) => !o && setRotated(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="sr-only">{t("vault.newRecovery")}</DialogTitle>
            <DialogDescription className="sr-only">{t("vault.newRecoveryBody")}</DialogDescription>
          </DialogHeader>
          {rotated ? <RecoveryKeyView code={rotated} onDone={() => setRotated(null)} /> : null}
        </DialogContent>
      </Dialog>
    </>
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
      <DialogContent className="sm:max-w-md">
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
  const [created, setCreated] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-6xl">
      <ScreenHeader title={t("vault.title")} sub={t("vault.sub")} />
      {loading ? (
        <div role="status" className="grid place-items-center py-16">
          <Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
          <span className="sr-only">{t("app.loading")}</span>
        </div>
      ) : created ? (
        <Panel>
          <RecoveryKeyView code={created} onDone={() => setCreated(null)} />
        </Panel>
      ) : !exists ? (
        <SetupFlow onCreated={setCreated} />
      ) : unlocked ? (
        <VaultFiles />
      ) : (
        <UnlockFlow />
      )}
    </div>
  );
}
