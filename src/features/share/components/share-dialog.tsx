"use client";

import { Check, Copy, Link2, Loader2, Send } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ProgressBar } from "@/components/app/progress-ring";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { canShareFiles, fileAsFile, SHARE_FILES_LIMIT, shareFiles } from "@/features/files";
import { formatBytes, type FileEntry, type ShareEntry } from "@/features/library";
import { useMedia } from "@/hooks/use-media";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { shareBot } from "../bot";
import { createShare, relayUrl, type ShareProgress } from "../create-share";
import { DOWNLOAD_LIMITS, EXPIRY_DAYS, type ExpiryDays } from "../link";

export interface ShareTarget {
  entries: FileEntry[];
  names: string[];
  /** The album or person these files are. */
  group?: string;
}

/** Making the link copies everything through this tab, so a big one takes a while. */
const LARGE = 300 * 1024 ** 2;

/** Share one or more files: send the files to an app, or make a private link (several files: one ZIP). */
export function ShareDialog({ target, onClose }: { target: ShareTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="md:max-w-lg">{target ? <ShareBody target={target} /> : null}</DialogContent>
    </Dialog>
  );
}

function Choice<T extends string | number | null>({
  label,
  options,
  value,
  onChange,
  render,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  render: (v: T) => string;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Chip key={String(o)} on={o === value} onClick={() => onChange(o)}>
            {render(o)}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}

function ShareBody({ target }: { target: ShareTarget }) {
  const t = useT();
  const fmt = useFormatter();
  const single = target.entries.length === 1 ? target.entries[0] : undefined;
  const title = target.group
    ? t("share.title", { name: target.group })
    : single
      ? t("share.title", { name: target.names[0] ?? "" })
      : t("share.titleMany", { count: target.entries.length });
  const totalSize = target.entries.reduce((n, e) => n + e.size, 0);
  // Sending files to an app is a phone thing; on a computer the link is the way.
  const touch = useMedia("(pointer: coarse)");
  const [sending, setSending] = useState(false);
  const [days, setDays] = useState<ExpiryDays>(7);
  const [limit, setLimit] = useState<number | null>(null);
  const [password, setPassword] = useState("");
  const [progress, setProgress] = useState<ShareProgress | null>(null);
  const [result, setResult] = useState<ShareEntry | null>(null);
  const [copied, setCopied] = useState(false);
  const making = useRef<AbortController | null>(null);

  const send = async () => {
    if (!canShareFiles()) return toast.error(t("files.shareUnsupported"));
    if (totalSize > SHARE_FILES_LIMIT) return toast.error(t("files.shareTooBig"));
    setSending(true);
    try {
      const files = await Promise.all(target.entries.map((e, i) => fileAsFile(e, target.names[i] ?? e.name)));
      await shareFiles(files);
    } catch {
      toast.error(t("files.downloadFailed"));
    } finally {
      setSending(false);
    }
  };

  const zipName = target.group
    ? `${target.group.replace(/[\\/:*?"<>|]/g, "-")}.zip`
    : `${t("files.zipName")} ${new Date().toISOString().slice(0, 10)}.zip`;
  const makeLink = async () => {
    setProgress({ phase: "encrypting", done: 0, total: 1 });
    const stop = new AbortController();
    making.current = stop;
    try {
      const share = await createShare(
        target.entries,
        target.names,
        zipName,
        { expiresInDays: days, maxDownloads: limit, password },
        (p) => !stop.signal.aborted && setProgress(p),
        stop.signal,
      );
      setResult(share);
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      if (stop.signal.aborted) toast(t("share.cancelled"));
      else if (code === "share-incomplete") toast.error(t("share.incomplete"));
      else if (code === "share-too-big") toast.error(t("share.tooBig"));
      else toast.error(t("share.failed", { error: code }));
    } finally {
      setProgress(null);
    }
  };

  const copy = async (url: string) => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    toast.success(t("share.copied"));
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">{title}</DialogTitle>
        <DialogDescription>
          {target.group ? `${t("files.items", { count: target.entries.length })}, ` : ""}
          {formatBytes(totalSize)}
        </DialogDescription>
      </DialogHeader>

      {touch ? (
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending}
          className="flex items-center gap-3.5 rounded-xl border px-4 py-3 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted disabled:opacity-60"
        >
          {sending ? (
            <Loader2 aria-hidden="true" className="size-5 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <Send aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          )}
          <span className="grid gap-0.5">
            <span className="text-[0.9375rem] font-medium md:text-sm">
              {sending ? t("files.preparing", { count: target.entries.length }) : t("files.sendTo")}
            </span>
            <span className="text-[0.8125rem] text-pretty text-muted-foreground">{t("share.sendBody")}</span>
          </span>
        </button>
      ) : null}

      <section className={cn("grid gap-5", touch && "border-t pt-5")}>
        <div className="grid gap-1">
          <h3 className="text-base font-semibold md:text-[0.9375rem]">{t("share.linkTitle")}</h3>
          <p className="text-sm text-pretty text-muted-foreground">
            {t("share.linkBody")}
            {single ? null : ` ${t("share.zipNote", { count: target.entries.length, name: zipName })}`}
          </p>
        </div>
        {!relayUrl() ? (
          <p className="text-sm text-muted-foreground">{t("share.noRelay")}</p>
        ) : result ? (
          <div className="grid gap-3" aria-live="polite">
            <p className="flex items-center gap-2 text-sm font-medium text-success">
              <Check aria-hidden="true" className="size-4" />
              {t("share.ready")}
            </p>
            <div className="flex gap-2">
              <Input
                readOnly
                value={result.url}
                aria-label={t("share.linkTitle")}
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button onClick={() => void copy(result.url)} aria-label={t("share.copy")}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("share.expiresOn", { date: fmt.dateTime(result.expiresAt) })}
            </p>
            {typeof navigator.share === "function" ? (
              <Button
                variant="outline"
                onClick={() =>
                  void navigator.share({ url: result.url, title: result.name }).catch(() => undefined)
                }
              >
                {t("share.shareLink")}
              </Button>
            ) : null}
          </div>
        ) : progress ? (
          <div className="grid gap-2" role="status" aria-live="polite">
            <p className="text-sm">
              {progress.phase === "encrypting"
                ? t("share.encrypting", {
                    percent: Math.round((progress.done / Math.max(1, progress.total)) * 100),
                  })
                : t("share.waiting")}
            </p>
            <ProgressBar
              value={
                progress.phase === "encrypting"
                  ? progress.done / Math.max(1, progress.total)
                  : progress.received / Math.max(1, progress.total)
              }
            />
            <p className="text-xs text-muted-foreground">{t("share.botHint", { bot: shareBot() })}</p>
            <Button variant="outline" onClick={() => making.current?.abort()}>
              {t("common.cancel")}
            </Button>
          </div>
        ) : (
          <div className="grid gap-5">
            <Choice
              label={t("share.expiry")}
              options={EXPIRY_DAYS}
              value={days}
              onChange={setDays}
              render={(d) => (d === 1 ? t("share.day") : t("share.days", { count: d }))}
            />
            <Choice
              label={t("share.limit")}
              options={DOWNLOAD_LIMITS}
              value={limit}
              onChange={setLimit}
              render={(l) =>
                l === null ? t("share.unlimited") : l === 1 ? t("share.once") : t("share.times", { count: l })
              }
            />
            <div className="grid gap-2">
              <Label htmlFor="share-password">{t("share.password")}</Label>
              <Input
                id="share-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {target.entries.some((e) => e.vault) ? (
              <p className="text-xs text-muted-foreground">{t("share.vaultNote")}</p>
            ) : null}
            {totalSize > LARGE ? <p className="text-xs text-muted-foreground">{t("share.large")}</p> : null}
            <Button size="lg" onClick={() => void makeLink()}>
              <Link2 aria-hidden="true" />
              {t("share.create")}
            </Button>
          </div>
        )}
      </section>
    </>
  );
}
