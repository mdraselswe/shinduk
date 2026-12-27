"use client";

import { ChevronUp, CircleAlert, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProgressBar, ProgressRing } from "@/components/app/progress-ring";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { intlLocale } from "@/config/locale";
import { ROUTES } from "@/config/routes";
import { formatBytes, useLive } from "@/features/library";
import { HOLD_TEXT, resumeText, uploadEngine, useUploadEngine, waitReason } from "@/features/uploader";
import { usePhone } from "@/hooks/use-media";
import { useRootFlag } from "@/hooks/use-root-flag";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { inApp } from "@/infrastructure/native";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { useActive } from "./nav";
import { bytesLeft, NO_UPLOADS, summariseQueue } from "./queue-summary";

function duration(seconds: number, locale: string): string {
  const fmt = (value: number, unit: "hour" | "minute" | "second") =>
    new Intl.NumberFormat(intlLocale(locale), { style: "unit", unit, unitDisplay: "short" }).format(value);
  if (seconds >= 3600)
    return `${fmt(Math.floor(seconds / 3600), "hour")} ${fmt(Math.round((seconds % 3600) / 60), "minute")}`;
  if (seconds >= 60) return fmt(Math.round(seconds / 60), "minute");
  return fmt(Math.max(1, Math.round(seconds)), "second");
}

/**
 * Uploads that run while you look at something else: a slim bar above the
 * tabs on a phone, a card in the corner on a desktop. The Backup screen shows
 * all of this itself, so it is hidden there.
 */
export function UploadDock() {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const phone = usePhone();
  const onBackup = useActive()(ROUTES.upload);
  const engine = useUploadEngine();
  const { data: q } = useLive("dock-queue", summariseQueue, NO_UPLOADS, {
    tables: ["queue"],
    throttleMs: 700,
  });
  const { data: left } = useLive("dock-bytes", bytesLeft, 0, { tables: ["queue"], throttleMs: 30_000 });
  const [open, setOpen] = useState(false);
  const [celebrate, setCelebrate] = useState(0);
  const wasPending = useRef(false);

  // When the last pending upload finishes, lift the lid for a moment.
  useEffect(() => {
    if (q.pending > 0) {
      wasPending.current = true;
      return;
    }
    if (!wasPending.current) return;
    wasPending.current = false;
    setCelebrate(q.finished);
    const timer = setTimeout(() => setCelebrate(0), 6000);
    return () => clearTimeout(timer);
  }, [q.pending, q.finished]);

  const shown = !onBackup && (q.pending > 0 || q.failed > 0 || celebrate > 0);
  useRootFlag("dock", shown);
  if (!shown) return null;

  const finished = celebrate > 0 && q.pending === 0;
  const secondsLeft = engine.speed > 0 ? left / engine.speed : null;
  const waits = waitReason(engine);
  const title = finished
    ? t("dock.finished", { count: celebrate })
    : q.pending === 0
      ? t("status.failed", { count: q.failed })
      : engine.paused
        ? t("dock.paused")
        : waits === "telegram"
          ? t("dock.waitTelegram", { time: resumeText(engine.resumeAt, fmt) })
          : waits
            ? t(HOLD_TEXT[waits])
            : t("dock.summary", { done: q.finished, total: q.total });
  const sub =
    q.pending === 0
      ? null
      : engine.speed > 0 && secondsLeft
        ? t("dock.left", { speed: formatBytes(engine.speed), time: duration(secondsLeft, locale) })
        : t("dock.waiting", { count: q.pending });

  const face = (
    <button
      type="button"
      onClick={() => setOpen((o) => !o)}
      aria-expanded={open}
      aria-label={`${title}. ${t(open ? "dock.collapse" : "dock.expand")}`}
      className="flex h-15 w-full items-center gap-3.5 px-4 text-left outline-none focus-visible:bg-muted active:bg-muted md:h-18 md:px-5"
    >
      {finished ? (
        <LogoMark className="size-7" lifted />
      ) : q.pending === 0 ? (
        <CircleAlert aria-hidden="true" className="size-6.5 text-muted-foreground" strokeWidth={1.75} />
      ) : (
        <ProgressRing value={engine.running && q.total ? q.finished / q.total : 0} size={32} stroke={4} />
      )}
      <span className="min-w-0 flex-1 nums" aria-live="polite">
        <span className="block truncate text-sm font-semibold">{title}</span>
        {sub ? <span className="block truncate text-xs text-muted-foreground">{sub}</span> : null}
      </span>
      <ChevronUp
        aria-hidden="true"
        className={cn(
          "size-4.5 text-muted-foreground transition-transform duration-(--motion-fast)",
          open && !phone && "rotate-180",
        )}
      />
    </button>
  );

  const details = (
    <>
      {engine.active.length > 0 ? (
        <ul className="grid gap-3.5">
          {engine.active.map((a) => (
            <li key={a.id} className="grid gap-1.5">
              <div className="flex justify-between gap-3 text-[0.8125rem]">
                <span className="truncate">{a.name}</span>
                <span className="shrink-0 text-muted-foreground nums">
                  {a.phase === "reading"
                    ? t("upload.state.reading")
                    : `${formatBytes(a.done)} / ${formatBytes(a.size)}`}
                </span>
              </div>
              <ProgressBar value={a.size ? a.done / a.size : 0} label={a.name} />
            </li>
          ))}
        </ul>
      ) : null}
      {engine.lastError?.startsWith("flood:") ? (
        <p className="text-sm text-pretty">{t("upload.err.flood", { seconds: engine.lastError.slice(6) })}</p>
      ) : null}
      {q.pending > 0 && !inApp() ? (
        <p className="text-[0.8125rem] text-pretty text-muted-foreground">{t("upload.keepOpen")}</p>
      ) : null}
      <div className="flex flex-wrap gap-2 max-md:*:flex-1">
        {q.failed > 0 ? (
          <Button variant="outline" onClick={() => void uploadEngine.retryFailed()}>
            <RotateCcw aria-hidden="true" />
            {t("upload.retry")}
          </Button>
        ) : null}
        {engine.paused ? (
          <Button onClick={() => uploadEngine.resume()}>
            <Play aria-hidden="true" />
            {t("upload.resume")}
          </Button>
        ) : q.pending > 0 ? (
          <Button variant="outline" onClick={() => uploadEngine.pause()}>
            <Pause aria-hidden="true" />
            {t("upload.pause")}
          </Button>
        ) : null}
        <ButtonLink
          href={localeHref(locale, ROUTES.upload)}
          variant="ghost"
          className="text-primary md:ml-auto"
          onClick={() => setOpen(false)}
        >
          {t("dock.open")}
        </ButtonLink>
      </div>
    </>
  );

  return (
    <section
      data-dock=""
      aria-label={t("dock.title")}
      className="fixed inset-x-4 bottom-[calc(var(--tabs-h)+var(--safe-b)+0.25rem)] z-40 mx-auto max-w-md appear-up overflow-hidden rounded-2xl bg-popover shadow-(--shadow-overlay) md:inset-x-auto md:right-6 md:bottom-6 md:w-96 md:rounded-3xl"
    >
      {open && !phone ? <div className="grid gap-4 border-b p-5">{details}</div> : null}
      {face}
      {phone ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>{title}</DialogTitle>
            {details}
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
