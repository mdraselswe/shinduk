"use client";

import { AlertTriangle, CheckCircle2, Download, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ProgressBar } from "@/components/app/progress-ring";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBytes } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { decryptJson, decryptStream } from "@/lib/crypto";
import { downloadPieces, fetchShare, startDownload, type PublicShare } from "../create-share";
import { parseShareFragment, shareContentKey, type ShareManifest, type ShareSecret } from "../link";
import { forgetTicket, keepTicket, keptTicket } from "../ticket";

type Problem = "invalid" | "notFound" | "notReady" | "limit" | "failed";

type State =
  | { kind: "loading" }
  | { kind: "problem"; problem: Problem }
  | { kind: "password"; secret: ShareSecret; share: PublicShare; wrong: boolean }
  | {
      kind: "ready";
      secret: ShareSecret;
      share: PublicShare;
      manifest: ShareManifest;
      key: CryptoKey;
      /** The last try stopped in the middle. */
      failed?: boolean;
    }
  | { kind: "downloading"; manifest: ShareManifest; received: number; total: number }
  | { kind: "done"; manifest: ShareManifest };

function problemOf(error: unknown): Problem {
  const code = error instanceof Error ? error.message : "";
  if (code === "not_found") return "notFound";
  if (code === "not_ready") return "notReady";
  if (code === "limit_reached") return "limit";
  return "failed";
}

type SavePicker = (o: { suggestedName: string }) => Promise<FileSystemFileHandle>;

/** The public page a share link opens: fetch, decrypt in the browser, save. */
export function ShareDownload() {
  const t = useT();
  const fmt = useFormatter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const secret = parseShareFragment(window.location.hash);
      if (!secret) {
        setState({ kind: "problem", problem: "invalid" });
        return;
      }
      try {
        const share = await fetchShare(secret.id);
        if (!live) return;
        if (!share.ready) return setState({ kind: "problem", problem: "notReady" });
        // Used up by a download that this browser started and did not finish: it may go on.
        if (share.downloadsLeft === 0 && !keptTicket(secret.id))
          return setState({ kind: "problem", problem: "limit" });
        if (share.hasPassword) return setState({ kind: "password", secret, share, wrong: false });
        const key = await shareContentKey(secret);
        const manifest = await decryptJson<ShareManifest>(share.manifest, key);
        if (live) setState({ kind: "ready", secret, share, manifest, key });
      } catch (error) {
        if (live) setState({ kind: "problem", problem: problemOf(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    if (state.kind !== "password") return;
    setBusy(true);
    try {
      const key = await shareContentKey(state.secret, password);
      const manifest = await decryptJson<ShareManifest>(state.share.manifest, key);
      setState({ kind: "ready", secret: state.secret, share: state.share, manifest, key });
    } catch {
      setState({ ...state, wrong: true });
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (state.kind !== "ready") return;
    const { secret, manifest, key } = state;
    const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    let handle: FileSystemFileHandle | null = null;
    if (picker) {
      try {
        handle = await picker({ suggestedName: manifest.name });
      } catch {
        return; // cancelled
      }
    }
    try {
      const ticket = keptTicket(secret.id) ?? (await startDownload(secret.id));
      keepTicket(secret.id, ticket);
      let received = 0;
      setState({ kind: "downloading", manifest, received: 0, total: manifest.size });
      const plain = downloadPieces(secret.id, ticket)
        .pipeThrough(decryptStream(key))
        .pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              received += chunk.byteLength;
              setState({ kind: "downloading", manifest, received, total: manifest.size });
              controller.enqueue(chunk);
            },
          }),
        );
      if (handle) {
        await plain.pipeTo(await handle.createWritable());
      } else {
        const blob = await new Response(plain).blob();
        const url = URL.createObjectURL(
          new Blob([blob], { type: manifest.mime || "application/octet-stream" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = manifest.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      forgetTicket(secret.id);
      setState({ kind: "done", manifest });
    } catch (error) {
      // The ticket ran out: the next try asks for a new one.
      if (error instanceof Error && error.message === "ticket") forgetTicket(secret.id);
      const problem = problemOf(error);
      setState(problem === "failed" ? { ...state, failed: true } : { kind: "problem", problem });
    }
  };

  const problems: Record<Problem, string> = {
    invalid: t("dl.invalid"),
    notFound: t("dl.notFound"),
    notReady: t("dl.notReady"),
    limit: t("dl.limit"),
    failed: t("dl.failed"),
  };

  return (
    <div className="container-page grid min-h-[70dvh] place-items-center py-12">
      <div className="grid w-full max-w-sm gap-7 text-center">
        <div className="grid justify-items-center gap-3">
          <LogoMark className="size-12" lifted={state.kind === "done"} />
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">{t("dl.title")}</h1>
        </div>

        {state.kind === "loading" ? (
          <p role="status" className="flex items-center justify-center gap-2 text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {t("dl.loading")}
          </p>
        ) : state.kind === "problem" ? (
          <div role="alert" className="grid justify-items-center gap-2">
            <AlertTriangle aria-hidden="true" className="size-7 text-muted-foreground" />
            <p className="text-pretty">{problems[state.problem]}</p>
          </div>
        ) : state.kind === "password" ? (
          <form onSubmit={(e) => void unlock(e)} className="grid gap-3 text-left">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LockKeyhole aria-hidden="true" className="size-4" />
              {t("dl.passwordNeeded")}
            </p>
            <Label htmlFor="dl-pw">{t("share.password")}</Label>
            <Input
              id="dl-pw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={state.wrong || undefined}
              autoFocus
              required
            />
            {state.wrong ? (
              <p role="alert" className="text-sm text-destructive">
                {t("dl.wrongPassword")}
              </p>
            ) : null}
            <Button type="submit" disabled={busy || !password}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("vault.unlock")}
            </Button>
          </form>
        ) : state.kind === "ready" ? (
          <div className="grid gap-4">
            <div className="rounded-xl border bg-card p-5">
              <p className="font-medium break-words">{state.manifest.name}</p>
              <p className="text-sm text-muted-foreground">{formatBytes(state.manifest.size)}</p>
            </div>
            {state.failed ? (
              <p role="alert" className="text-sm text-destructive">
                {t("dl.failedKeep")}
              </p>
            ) : null}
            <Button size="lg" onClick={() => void download()}>
              <Download aria-hidden="true" />
              {t("dl.download")}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t("dl.expires", { date: fmt.dateTime(state.share.expiresAt) })}
              {state.share.downloadsLeft !== null
                ? `. ${t("dl.left", { count: state.share.downloadsLeft })}`
                : ""}
            </p>
          </div>
        ) : state.kind === "downloading" ? (
          <div role="status" aria-live="polite" className="grid gap-3">
            <p className="font-medium break-words">{state.manifest.name}</p>
            <ProgressBar value={state.total ? state.received / state.total : 0} label={state.manifest.name} />
            <p className="text-sm text-muted-foreground tabular-nums">
              {t("dl.downloading", {
                percent: state.total ? Math.round((state.received / state.total) * 100) : 0,
              })}
            </p>
          </div>
        ) : (
          <p className="flex items-center justify-center gap-2 font-medium text-success">
            <CheckCircle2 aria-hidden="true" className="size-5" />
            {t("dl.done")}
          </p>
        )}

        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck aria-hidden="true" className="size-3.5 text-primary" />
          {t("dl.private")}
        </p>
      </div>
    </div>
  );
}
