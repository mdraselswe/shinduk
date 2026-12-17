"use client";

import { Check, Copy, Link2, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ProgressBar } from "@/components/app/progress-ring";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { canShareFiles, fileAsFile, SHARE_FILES_LIMIT, shareFiles } from "@/features/files";
import { formatBytes, type FileEntry, type ShareEntry } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { createShare, relayUrl, shareBot, type ShareProgress } from "../create-share";
import { DOWNLOAD_LIMITS, EXPIRY_DAYS, type ExpiryDays } from "../link";

export interface ShareTarget {
  entries: FileEntry[];
  names: string[];
}

/** Share one or more files: send the files to an app, or make a private link (several files: one ZIP). */
export function ShareDialog({ target, onClose }: { target: ShareTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">{target ? <ShareBody target={target} /> : null}</DialogContent>
    </Dialog>
  );
}

function Segmented<T extends string | number | null>({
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
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={String(o)}
            type="button"
            aria-pressed={o === value}
            onClick={() => onChange(o)}
            className={cn(
              "h-(--control-h-sm) rounded-(--control-radius) border px-3 text-sm transition-colors duration-(--motion-fast)",
              o === value ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted",
            )}
          >
            {render(o)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ShareBody({ target }: { target: ShareTarget }) {
  const t = useT();
  const fmt = useFormatter();
  const single = target.entries.length === 1 ? target.entries[0] : undefined;
  const title = single
    ? t("share.title", { name: target.names[0] ?? "" })
    : t("share.titleMany", { count: target.entries.length });
  const totalSize = target.entries.reduce((n, e) => n + e.size, 0);
  const [sending, setSending] = useState(false);
  const [days, setDays] = useState<ExpiryDays>(7);
  const [limit, setLimit] = useState<number | null>(null);
  const [password, setPassword] = useState("");
  const [progress, setProgress] = useState<ShareProgress | null>(null);
  const [result, setResult] = useState<ShareEntry | null>(null);
  const [copied, setCopied] = useState(false);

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

  const zipName = `${t("files.zipName")} ${new Date().toISOString().slice(0, 10)}.zip`;
  const makeLink = async () => {
    setProgress({ phase: "encrypting", done: 0, total: 1 });
    try {
      const share = await createShare(
        target.entries,
        target.names,
        zipName,
        { expiresInDays: days, maxDownloads: limit, password },
        setProgress,
      );
      setResult(share);
    } catch (error) {
      toast.error(t("share.failed", { error: error instanceof Error ? error.message : String(error) }));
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
        <DialogTitle className="pr-8 break-words">{title}</DialogTitle>
        <DialogDescription>{formatBytes(totalSize)}</DialogDescription>
      </DialogHeader>

      <section className="grid gap-3 rounded-xl border p-4">
        <div className="grid gap-1">
          <h3 className="flex items-center gap-2 font-medium">
            <Send aria-hidden="true" className="size-4 text-primary" />
            {t("share.sendTitle")}
          </h3>
          <p className="text-sm text-muted-foreground">{t("share.sendBody")}</p>
        </div>
        <Button variant="outline" onClick={() => void send()} disabled={sending}>
          {sending ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Send aria-hidden="true" />}
          {sending ? t("files.preparing", { count: target.entries.length }) : t("files.sendTo")}
        </Button>
      </section>

      {target.entries.length > 0 ? (
        <section className="grid gap-4 rounded-xl border p-4">
          <div className="grid gap-1">
            <h3 className="flex items-center gap-2 font-medium">
              <Link2 aria-hidden="true" className="size-4 text-primary" />
              {t("share.linkTitle")}
            </h3>
            <p className="text-sm text-muted-foreground">{t("share.linkBody")}</p>
            {single ? null : (
              <p className="text-sm text-muted-foreground">
                {t("share.zipNote", { count: target.entries.length, name: zipName })}
              </p>
            )}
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
            </div>
          ) : (
            <div className="grid gap-4">
              <Segmented
                label={t("share.expiry")}
                options={EXPIRY_DAYS}
                value={days}
                onChange={setDays}
                render={(d) => (d === 1 ? t("share.day") : t("share.days", { count: d }))}
              />
              <Segmented
                label={t("share.limit")}
                options={DOWNLOAD_LIMITS}
                value={limit}
                onChange={setLimit}
                render={(l) =>
                  l === null
                    ? t("share.unlimited")
                    : l === 1
                      ? t("share.once")
                      : t("share.times", { count: l })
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
              <Button onClick={() => void makeLink()}>
                <Link2 aria-hidden="true" />
                {t("share.create")}
              </Button>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}
