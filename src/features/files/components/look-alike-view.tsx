"use client";

import { Check, Loader2, ScanSearch, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBytes, type FileEntry } from "@/features/library";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { keepOne, stillThere, toggleIn } from "../look-alike-pick";
import { lookAlikes, scanLooks, type LookProgress } from "../look-alike-scan";
import { FileThumb } from "./file-thumb";

type State =
  | { kind: "idle" }
  | { kind: "scanning"; progress: LookProgress }
  | { kind: "ready"; groups: FileEntry[][] }
  | { kind: "failed" };

/**
 * Photos that look alike (a resized, re-compressed or converted copy), in
 * groups. The biggest copy of each is kept; the others are ticked for the
 * Trash. One of each group always stays, also when another was deleted from
 * the viewer meanwhile. `ready`: the whole library is read, so nothing is
 * compared before that.
 */
export function LookAlikeView({
  photos,
  ready,
  onOpen,
  onTrash,
}: {
  photos: readonly FileEntry[];
  ready: boolean;
  onOpen: (entry: FileEntry) => void;
  onTrash: (entries: FileEntry[]) => void;
}) {
  const t = useT();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [runs, setRuns] = useState(0);

  // Reads the list once per look (runs), not each time the library changes.
  const look = useEffectEvent(async (signal: AbortSignal) => {
    const only = photos.filter((f) => f.kind === "photo");
    await scanLooks(only, (progress) => !signal.aborted && setState({ kind: "scanning", progress }), signal);
    return lookAlikes(only);
  });
  const show = useEffectEvent((groups: FileEntry[][]) => {
    setTicked(new Set(groups.flatMap((g) => g.slice(1).map((f) => f.id))));
    setState({ kind: "ready", groups });
  });
  const fail = useEffectEvent(() => setState({ kind: "failed" }));
  useEffect(() => {
    if (!ready) return;
    const stop = new AbortController();
    void look(stop.signal).then(
      (groups) => !stop.signal.aborted && show(groups),
      () => !stop.signal.aborted && fail(),
    );
    return () => stop.abort();
  }, [runs, ready]);

  if (state.kind === "scanning" || state.kind === "idle") {
    const progress = state.kind === "scanning" ? state.progress : { done: 0, total: 0 };
    const share = progress.total ? progress.done / progress.total : 0;
    return (
      <div role="status" aria-live="polite" className="mx-auto grid max-w-md gap-3 px-4 py-10 text-center">
        <Loader2 aria-hidden="true" className="mx-auto size-6 animate-spin text-primary" />
        <p className="text-[0.9375rem] md:text-sm">{t("lookAlike.scanning")}</p>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full origin-left rounded-full bg-primary transition-transform duration-(--motion-fast) ease-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${String(share)})` }}
          />
        </div>
        <p className="text-[0.8125rem] text-muted-foreground nums md:text-xs">
          {progress.done} / {progress.total}
        </p>
      </div>
    );
  }
  if (state.kind === "failed") {
    return (
      <div className="grid justify-items-center gap-3 px-4 py-10 text-center">
        <p className="text-[0.9375rem] md:text-sm">{t("lookAlike.failed")}</p>
        <Button
          variant="outline"
          onClick={() => {
            setState({ kind: "idle" });
            setRuns((n) => n + 1);
          }}
        >
          {t("app.retry")}
        </Button>
      </div>
    );
  }
  const groups = stillThere(state.groups, new Set(photos.map((f) => f.id)));
  if (!groups.length) {
    return (
      <div className="grid justify-items-center gap-2 px-4 py-12 text-center">
        <ScanSearch aria-hidden="true" className="size-8 text-primary" />
        <p className="text-[0.9375rem] font-semibold md:text-sm">{t("lookAlike.none")}</p>
        <p className="max-w-sm text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
          {t("lookAlike.how")}
        </p>
      </div>
    );
  }

  const going = keepOne(groups, ticked);
  const chosen = groups.flat().filter((f) => going.has(f.id));
  const trash = () => {
    onTrash(chosen);
    const gone = new Set(chosen.map((f) => f.id));
    setTicked(new Set());
    setState({
      kind: "ready",
      groups: groups.map((g) => g.filter((f) => !gone.has(f.id))).filter((g) => g.length > 1),
    });
  };

  return (
    <div className="grid gap-5 px-4 pb-32 md:px-6">
      <p className="max-w-2xl text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
        {t("lookAlike.intro", { count: groups.length })}
      </p>
      {groups.map((group) => (
        <section
          key={group[0]?.id}
          aria-label={t("lookAlike.group", { count: group.length })}
          className="grid gap-2 [contain-intrinsic-size:auto_160px] [content-visibility:auto]"
        >
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {group.map((entry, index) => {
              const on = going.has(entry.id);
              return (
                <li key={entry.id} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpen(entry)}
                    aria-label={`${t("files.open")}: ${entry.name}`}
                    className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <FileThumb
                      entry={entry}
                      className={cn("size-28 rounded-xl md:size-32", on && "opacity-60")}
                      iconClassName="size-6"
                    />
                  </button>
                  <label className="absolute top-1.5 right-1.5 grid size-7 cursor-pointer place-items-center rounded-full bg-background/90 shadow-(--shadow-control)">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={on}
                      onChange={() => setTicked(toggleIn(group, going, entry.id))}
                      aria-label={t(on ? "lookAlike.keepThis" : "lookAlike.trashThis", { name: entry.name })}
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid size-5 place-items-center rounded-full border-2 border-muted-foreground/40 peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                        on && "border-destructive bg-destructive text-background",
                      )}
                    >
                      {on ? <Trash2 className="size-3" /> : null}
                    </span>
                  </label>
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground nums">
                    {index === 0 ? <Check aria-hidden="true" className="size-3.5 text-success" /> : null}
                    {entry.width && entry.height ? `${String(entry.width)}×${String(entry.height)} · ` : ""}
                    {formatBytes(entry.size)}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <div className="sticky bottom-[calc(var(--safe-b)+5.5rem)] z-10 flex justify-center md:bottom-6">
        <Button
          variant="destructive"
          disabled={!chosen.length}
          onClick={trash}
          className="shadow-(--shadow-overlay)"
        >
          <Trash2 aria-hidden="true" />
          {t("lookAlike.trash", { count: chosen.length })}
        </Button>
      </div>
    </div>
  );
}
