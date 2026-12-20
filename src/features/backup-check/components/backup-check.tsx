"use client";

import { CircleAlert, Loader2, ShieldCheck } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/app/confirm-dialog";
import { ListRow } from "@/components/app/list-group";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { forgetMissing } from "@/features/files";
import { formatBytes, lostFiles, useLive, type FileEntry } from "@/features/library";
import { filesStillHere, sendAgain } from "@/features/uploader";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useT } from "@/i18n/client";
import { backupCheck, checkBackup, checkRecord, type CheckRecord } from "../check";

/** At most this many names in the list; the numbers count them all. */
const SHOWN = 200;

/** Settings → Library: is everything still on Telegram? Rows for a ListGroup. */
export function BackupCheck() {
  const t = useT();
  const ago = useRelativeTime();
  const state = useSyncExternalStore(backupCheck.subscribe, backupCheck.getSnapshot, backupCheck.getSnapshot);
  const { data } = useLive(
    "backup-check",
    async () => ({ record: await checkRecord(), lost: await lostFiles() }),
    { record: {} as CheckRecord, lost: [] as FileEntry[] },
    { keep: true },
  );
  const [lost, setLost] = useState<{ here: FileEntry[]; elsewhere: FileEntry[] } | null>(null);
  const [opening, setOpening] = useState(false);

  const check = async () => {
    try {
      const missing = await checkBackup();
      if (missing === 0) toast.success(t("check.allThere"));
      else if (missing) toast.warning(t("check.lost", { count: missing }));
    } catch (error) {
      console.warn("Backup check:", error);
      toast.error(t("check.failed"));
    }
  };
  const open = async () => {
    setOpening(true);
    try {
      const here = await filesStillHere(data.lost);
      setLost({ here, elsewhere: data.lost.filter((f) => !here.includes(f)) });
    } finally {
      setOpening(false);
    }
  };
  const { finished } = data.record;

  return (
    <>
      <ListRow
        icon={ShieldCheck}
        tone={1}
        title={t("check.title")}
        sub={
          state.running
            ? t("check.running", { done: state.done, total: state.total })
            : finished
              ? t("check.finished", { when: ago(finished.at), count: finished.files })
              : t("check.never")
        }
        onClick={() => void check()}
        disabled={state.running}
        trailing={
          state.running ? (
            <Loader2 aria-hidden="true" className="size-4.5 animate-spin text-muted-foreground" />
          ) : null
        }
      />
      {data.lost.length ? (
        <ListRow
          icon={CircleAlert}
          tone="danger"
          title={t("check.lost", { count: data.lost.length })}
          sub={t("check.lostSub")}
          onClick={() => void open()}
          disabled={opening}
        />
      ) : null}
      <Dialog open={lost !== null} onOpenChange={(next) => !next && setLost(null)}>
        <DialogContent className="sm:max-w-lg">
          {lost ? <Lost {...lost} onClose={() => setLost(null)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Lost({
  here,
  elsewhere,
  onClose,
}: {
  here: FileEntry[];
  elsewhere: FileEntry[];
  onClose: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    try {
      toast.success(t("upload.queued", { count: await sendAgain(here) }));
      onClose();
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("check.lost", { count: here.length + elsewhere.length })}</DialogTitle>
        <DialogDescription>{t("check.lostBody")}</DialogDescription>
      </DialogHeader>
      {here.length ? <Names title={t("check.here", { count: here.length })} files={here} /> : null}
      {elsewhere.length ? (
        <>
          <Names title={t("check.elsewhere", { count: elsewhere.length })} files={elsewhere} />
          <p className="text-sm text-pretty text-muted-foreground">{t("check.elsewhereBody")}</p>
        </>
      ) : null}
      <DialogFooter>
        {elsewhere.length ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              confirm.ask({
                title: t("check.forgetTitle", { count: elsewhere.length }),
                body: t("check.forgetBody"),
                confirmLabel: t("files.forgetMissing"),
                destructive: true,
                onConfirm: async () => {
                  await forgetMissing(elsewhere.map((f) => f.id));
                  onClose();
                },
              })
            }
          >
            {t("check.forget", { count: elsewhere.length })}
          </Button>
        ) : null}
        {here.length ? (
          <Button disabled={busy} onClick={() => void send()}>
            {t("check.sendAgain", { count: here.length })}
          </Button>
        ) : null}
      </DialogFooter>
      {confirm.dialog}
    </>
  );
}

function Names({ title, files }: { title: string; files: FileEntry[] }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="max-h-40 overflow-y-auto rounded-lg bg-muted p-3 text-xs">
        {files.slice(0, SHOWN).map((f) => (
          <li key={f.id} className="flex justify-between gap-3 py-0.5">
            <span className="truncate">{f.vault ? "•••" : f.path}</span>
            <span className="shrink-0 text-muted-foreground nums">{formatBytes(f.size)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
