"use client";

import { FileText, Folder, Loader2, LockKeyhole } from "lucide-react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { ROUTES } from "@/config/routes";
import { formatBytes } from "@/features/library";
import { readText } from "@/features/read-text";
import { inboxInQueue } from "@/features/uploader";
import { isVaultUnlocked, vaultExists } from "@/features/vault";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { dropInbox, inboxFiles, inMemory, onInbox, openInbox } from "@/infrastructure/native";
import { localeHref } from "@/lib/locale-href";
import { readStorage, writeStorage } from "@/lib/storage";
import { keepArrival, type Place } from "../keep";
import { fileName, nextArrival, type Arrival } from "../scan";

const READ_KEY = "shinduk.scan.read";
/** Names shown of what was shared. */
const SHOWN = 4;

/** Asks where to keep what other apps shared and what was scanned, one thing after the other (Android app). */
export function InboxHost() {
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [vault, setVault] = useState(false);
  const look = async () => {
    try {
      const files = await inboxFiles();
      const next = files.length ? nextArrival(files, await inboxInQueue()) : null;
      if (next) setVault(await vaultExists());
      // While somebody is answering, what they answer about stays.
      setArrival((now) => now ?? next);
    } catch (error) {
      console.warn("Could not look in the inbox:", error);
    }
  };
  const cameIn = useEffectEvent(() => void look());
  useEffect(() => {
    queueMicrotask(() => cameIn());
    return onInbox(() => cameIn());
  }, []);

  const done = () => {
    setArrival(null);
    // After the dialog is gone: a second scan, or more files.
    setTimeout(() => void look(), 400);
  };

  return (
    <Dialog open={arrival !== null}>
      <DialogContent showCloseButton={false}>
        {arrival ? <Body key={arrival.group} arrival={arrival} vault={vault} onDone={done} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ arrival, vault, onDone }: { arrival: Arrival; vault: boolean; onDone: () => void }) {
  const t = useT();
  const fmt = useFormatter();
  const router = useRouter();
  const locale = useLocale();
  const scan = arrival.kind === "scan" ? arrival : null;
  const [place, setPlace] = useState<Place>("files");
  const [name, setName] = useState(() =>
    t("scan.name", { date: fmt.date(Date.now(), { dateStyle: "medium" }) }),
  );
  const [format, setFormat] = useState<"pdf" | "photos">("pdf");
  const [card, setCard] = useState(false);
  const [read, setRead] = useState(() => readStorage<string>(READ_KEY, "") === "yes");
  const [busy, setBusy] = useState(false);
  /** The page being read, from 1. */
  const [reading, setReading] = useState(0);
  const [stop] = useState(() => new AbortController());
  const pages = scan?.pages ?? [];
  const reads = read && place === "files";

  const readPages = async (): Promise<string[]> => {
    const texts: string[] = [];
    for (const [i, page] of pages.entries()) {
      if (stop.signal.aborted) break;
      setReading(i + 1);
      const skipped = new Promise<null>((resolve) =>
        stop.signal.addEventListener("abort", () => resolve(null), { once: true }),
      );
      const text = await Promise.race([inMemory(openInbox(page)).then(readText), skipped]);
      if (text === null) break;
      texts.push(text);
    }
    setReading(0);
    return texts;
  };

  const keep = async () => {
    setBusy(true);
    try {
      const texts = scan && reads ? await readPages().catch(unread) : [];
      const result = await keepArrival(arrival, {
        place,
        label: t(place === "vault" ? "upload.source.vault" : "upload.source.phone"),
        folder: t("scan.folder"),
        name: fileName(name) || t("scan.row"),
        format: card ? "card" : format,
        texts,
      });
      onDone();
      if (result.unreadable) toast.warning(t("upload.unreadable", { count: result.unreadable }));
      if (place === "vault" && result.queued && !isVaultUnlocked()) {
        toast(t("upload.err.vault-locked"), {
          duration: 15_000,
          action: {
            label: t("vault.unlock"),
            onClick: () => router.push(localeHref(locale, ROUTES.vault) as Route),
          },
        });
      } else if (result.queued) toast.success(t("upload.queued", { count: result.queued }));
      else if (result.already) toast(t("upload.allBackedUp", { count: result.already }));
    } catch (error) {
      console.error("Could not keep what came in:", error);
      toast.error(t("upload.queueFailed"));
      setBusy(false);
    }
  };
  const unread = (error: unknown): string[] => {
    console.warn("Could not read the scan:", error);
    setReading(0);
    toast.warning(t("scan.unread"));
    return [];
  };
  const discard = async () => {
    setBusy(true);
    await dropInbox(arrival.all.map((f) => f.doc)).catch(() => undefined);
    onDone();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(scan ? "scan.saveTitle" : "scan.sharedTitle")}</DialogTitle>
        <DialogDescription>
          {scan
            ? t("scan.pages", { count: pages.length })
            : `${t("scan.files", { count: arrival.all.length })} · ${formatBytes(arrival.all.reduce((n, f) => n + f.size, 0))}`}
        </DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="grid min-w-0 gap-5">
        {scan ? (
          <>
            <div className="grid gap-2">
              <Label htmlFor="scan-name">{t("scan.nameLabel")}</Label>
              <Input id="scan-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            </div>
            {card ? null : (
              <Segmented
                label={t("scan.format")}
                value={format}
                onChange={setFormat}
                options={[
                  { value: "pdf", label: t("scan.pdf") },
                  { value: "photos", label: t("scan.photos") },
                ]}
              />
            )}
            {pages.length === 2 ? (
              <Tick checked={card} onChange={setCard} title={t("scan.card")} sub={t("scan.cardSub")} />
            ) : null}
          </>
        ) : (
          <ul className="grid gap-1.5">
            {arrival.all.slice(0, SHOWN).map((f) => (
              <li key={f.doc} className="flex min-w-0 items-center gap-2.5 text-[0.9375rem] md:text-sm">
                <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{f.name}</span>
              </li>
            ))}
            {arrival.all.length > SHOWN ? (
              <li className="text-sm text-muted-foreground">
                {t("scan.more", { count: arrival.all.length - SHOWN })}
              </li>
            ) : null}
          </ul>
        )}
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t("scan.where")}</p>
          <Segmented
            label={t("scan.where")}
            value={place}
            onChange={(next) => (next === "vault" && !vault ? undefined : setPlace(next))}
            options={[
              { value: "files", label: t("scan.toFiles"), icon: Folder },
              ...(vault ? [{ value: "vault" as const, label: t("app.vault"), icon: LockKeyhole }] : []),
            ]}
          />
          <p className="text-xs text-pretty text-muted-foreground">
            {t(!vault ? "scan.noVault" : place === "vault" ? "scan.vaultSub" : "scan.filesSub")}
          </p>
        </div>
        {scan && place === "files" ? (
          <Tick
            checked={read}
            onChange={(on) => {
              setRead(on);
              writeStorage(READ_KEY, on ? "yes" : "no");
            }}
            title={t("scan.read")}
            sub={t("scan.readSub")}
          />
        ) : null}
      </fieldset>
      <DialogFooter>
        {reading ? (
          <Button variant="outline" onClick={() => stop.abort()}>
            {t("scan.skipReading")}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => void discard()}>
            {t("scan.discard")}
          </Button>
        )}
        <Button disabled={busy} aria-busy={busy} onClick={() => void keep()}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          <span aria-live="polite">
            {reading ? t("scan.reading", { page: reading, pages: pages.length }) : t("common.save")}
          </span>
        </Button>
      </DialogFooter>
    </>
  );
}

function Tick({
  checked,
  onChange,
  title,
  sub,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  title: string;
  sub: string;
}) {
  return (
    <label className="flex items-start gap-3">
      <Checkbox checked={checked} onCheckedChange={(on) => onChange(Boolean(on))} className="mt-0.5" />
      <span className="grid gap-0.5">
        <span className="text-[0.9375rem] font-medium md:text-sm">{title}</span>
        <span className="text-xs text-pretty text-muted-foreground">{sub}</span>
      </span>
    </label>
  );
}
