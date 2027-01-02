"use client";

import {
  ArrowLeft,
  Copy,
  FolderInput,
  FolderLock,
  Globe,
  Link2,
  Link2Off,
  Loader2,
  TimerReset,
  Plus,
  QrCode,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useEffect, useEffectEvent, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/app/confirm-dialog";
import { Screen } from "@/components/app/screen";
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
import { features } from "@/config";
import type { BuildProgress } from "@/features/face-search";
import {
  formatBytes,
  mimeOf,
  useLive,
  type DropEntry,
  type DropGuestEntry,
  type DropViewEntry,
} from "@/features/library";
import { ensureDeviceSource, queuePicked, uploadEngine } from "@/features/uploader";
import { useFormatter, useT } from "@/i18n/client";
import { encryptJson } from "@/lib/crypto";
import { cleanPath, dropKey, joinPath, newId, OWNER_GUEST } from "../drop-link";
import { originals, syncFaces } from "../face-sync";
import { fetchFile, fetchThumb, openFile } from "../drop-transfer";
import { useNow } from "@/hooks/use-relative-time";
import {
  addGuest,
  addView,
  closeDrop,
  createDrop,
  DAY,
  extendGuest,
  GUEST_DAYS,
  GUEST_QUOTAS_GB,
  isClosed,
  linkOf,
  listDrops,
  ownerApi,
  ownerFiles,
  reopenDrop,
  revokeGuest,
  revokeView,
  shareNewKey,
  viewLinkOf,
  type DropFolderItem,
  type DropItem,
  type NewView,
} from "../drops-owner";
import { DropBrowser, type BrowserFile } from "./drop-browser";
import { QrDialog } from "./qr-dialog";
import { useSending } from "./use-sending";

const message = (t: ReturnType<typeof useT>, error: unknown) =>
  t("common.error", { error: error instanceof Error ? error.message : String(error) });

/** Shared folders people without Shinduk upload into (docs/adr/0014). */
export function DropsScreen() {
  const t = useT();
  const { data, loading } = useLive("drops", listDrops, []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  // A folder just made: its first step is a person's link, so that opens at once.
  const [fresh, setFresh] = useState<string | null>(null);
  const opened = data.find((d) => d.id === openId) ?? null;

  if (opened)
    return (
      <DropView
        key={opened.id}
        drop={opened}
        startAdding={fresh === opened.id}
        onBack={() => {
          setOpenId(null);
          setFresh(null);
        }}
      />
    );
  return (
    <Screen
      title={t("drops.title")}
      width="wide"
      actions={
        <Button onClick={() => setMaking(true)}>
          <Plus aria-hidden="true" />
          {t("drops.new")}
        </Button>
      }
    >
      <div className="grid gap-4">
        <p className="max-w-2xl text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
          {t("drops.intro")}
        </p>
        {loading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("app.loading")}
          </p>
        ) : data.length === 0 ? (
          <p className="py-8 text-center text-[0.9375rem] text-muted-foreground md:text-sm">
            {t("drops.none")}
          </p>
        ) : (
          <ul className="grid divide-y divide-border rounded-(--card-radius) bg-card shadow-(--shadow-card)">
            {data.map((drop) => (
              <li key={drop.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(drop.id)}
                  className="flex min-h-16 w-full items-center gap-3 px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isClosed(drop) ? (
                    <FolderLock aria-hidden="true" className="size-6 shrink-0 text-muted-foreground" />
                  ) : (
                    <FolderInput aria-hidden="true" className="size-6 shrink-0 text-primary" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-semibold md:text-sm">
                      {drop.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {isClosed(drop)
                        ? t("drops.closed")
                        : t("drops.people", { count: drop.guests.filter((g) => !g.revokedAt).length })}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <NewDropDialog
        open={making}
        onOpenChange={setMaking}
        onMade={(id) => {
          setFresh(id);
          setOpenId(id);
        }}
      />
    </Screen>
  );
}

function NewDropDialog({
  open,
  onOpenChange,
  onMade,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMade: (id: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const drop = await createDrop(name);
      setName("");
      onOpenChange(false);
      onMade(drop.id);
    } catch (error) {
      toast.error(message(t, error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("drops.new")}</DialogTitle>
          <DialogDescription>{t("drops.newBody")}</DialogDescription>
        </DialogHeader>
        <form id="new-drop" onSubmit={(e) => void submit(e)} className="grid gap-2">
          <Label htmlFor="new-drop-name">{t("drops.name")}</Label>
          <Input
            id="new-drop-name"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            maxLength={100}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="new-drop" disabled={busy || !name.trim()} aria-busy={busy}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("drops.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DropView({
  drop,
  startAdding,
  onBack,
}: {
  drop: DropEntry;
  startAdding: boolean;
  onBack: () => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const [items, setItems] = useState<DropItem[]>([]);
  const [folders, setFolders] = useState<DropFolderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(startAdding);
  const [extending, setExtending] = useState<DropGuestEntry | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [publicLink, setPublicLink] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [reading, setReading] = useState<BuildProgress | null>(null);
  const confirm = useConfirm();
  const now = useNow();
  const api = ownerApi(drop);
  const closed = isClosed(drop);

  const show = (listing: Awaited<ReturnType<typeof ownerFiles>>) => {
    setItems(listing.items.sort((a, b) => b.remote.createdAt - a.remote.createdAt));
    setFolders(listing.folders);
    setLoading(false);
  };
  const fail = (error: unknown) => {
    toast.error(message(t, error));
    setLoading(false);
  };
  const refresh = () => ownerFiles(drop).then(show, fail);
  const firstListing = useEffectEvent(() => ownerFiles(drop));
  const firstShow = useEffectEvent(show);
  const firstFail = useEffectEvent(fail);
  useEffect(() => {
    let live = true;
    void firstListing().then(
      (listing) => live && firstShow(listing),
      (error: unknown) => live && firstFail(error),
    );
    return () => {
      live = false;
    };
  }, [drop.id]);
  // A public link that has not heard of someone's key yet is told now.
  const tellViews = useEffectEvent(() => shareNewKey(drop));
  useEffect(() => {
    void tellViews();
  }, [drop.id]);

  const byId = new Map(items.map((i) => [i.remote.id, i]));
  const files: BrowserFile[] = items.map((i) => ({
    id: i.remote.id,
    name: i.meta.n,
    folder: i.meta.p,
    type: mimeOf(i.meta.n, i.meta.t),
    size: i.meta.s,
    modified: i.meta.m,
    createdAt: i.remote.createdAt,
    who: i.remote.guestId,
    from: i.from ?? t("drops.you"),
    trashed: Boolean(i.remote.trashedAt),
    thumb: i.remote.hasThumb ? (ahead) => fetchThumb(api, i.remote.id, i.key, ahead) : null,
  }));

  const upload = useSending({
    target: async () => ({ api, key: await dropKey(drop.ownerKey) }),
    there: files.filter((f) => f.who === OWNER_GUEST && !f.trashed),
    onEnd: () => void refresh(),
    onSent: (id, file) => originals.set(id, file),
  });

  const copy = async (chosen: BrowserFile[]) => {
    const id = toast.loading(t("drops.copying", { count: chosen.length }));
    try {
      const source = await ensureDeviceSource("device", t("upload.source.phone"));
      // Their folders are kept inside "From guests/<folder>".
      const groups = new Map<string, File[]>();
      for (const f of chosen) {
        const item = byId.get(f.id);
        if (!item) continue;
        const blob = await fetchFile(api, item.remote, item.key, item.meta.t);
        const to = joinPath(`${t("drops.libraryFolder")}/${drop.name}`, f.folder);
        const list = groups.get(to) ?? [];
        list.push(new File([blob], item.meta.n, { type: f.type, lastModified: item.meta.m }));
        groups.set(to, list);
      }
      const { queued, already } = await queuePicked(
        source.id,
        [...groups].map(([folder, files]) => ({ folder, files })),
      );
      uploadEngine.kick();
      // A file already backed up (by you, or copied before) is not sent twice.
      if (queued === 0 && already > 0) toast.info(t("drops.allAlready", { count: already }), { id });
      else
        toast.success(
          already > 0
            ? `${t("drops.copied", { count: queued })} · ${t("drops.someAlready", { count: already })}`
            : t("drops.copied", { count: queued }),
          { id },
        );
    } catch (error) {
      toast.error(message(t, error), { id });
    }
  };

  const load = async (file: BrowserFile, signal?: AbortSignal) => {
    const item = byId.get(file.id);
    if (!item) throw new Error("missing");
    return fetchFile(api, item.remote, item.key, file.type, signal);
  };
  const open = (file: BrowserFile) => {
    const item = byId.get(file.id);
    if (!item) throw new Error("missing");
    return openFile(api, item.remote, item.key);
  };
  const act = (work: Promise<unknown>) =>
    void work.catch((error: unknown) => toast.error(message(t, error))).finally(() => void refresh());

  const views = (drop.views ?? []).filter((v) => !v.revokedAt && v.expiresAt > now);
  const viewName = (v: DropViewEntry) =>
    v.folders
      ? v.folders.map((f) => (f === "" ? t("drops.publicRoot") : f)).join(", ")
      : t("drops.publicEverything");
  // Links with "find my photos": their faces are read here, again when photos come or go.
  const faceViews = features.faceSearch && !closed ? views.filter((v) => v.faces) : [];
  const faceWork =
    loading || faceViews.length === 0
      ? ""
      : [
          ...faceViews.map((v) => v.id),
          ...items.filter((i) => !i.remote.trashedAt).map((i) => i.remote.id),
        ].join();
  const readFaces = useEffectEvent(async (signal: AbortSignal) => {
    try {
      for (const view of faceViews) {
        const result = await syncFaces(drop, view, items, {
          signal,
          onProgress: (p) => setReading(p.done < p.total ? p : null),
        });
        if (result.full) toast.info(t("drops.facesFull"));
        if (result.missed > 0) toast.info(t("drops.facesMissed", { count: result.missed }));
      }
    } catch (error) {
      if (!signal.aborted) toast.error(message(t, error));
    }
  });
  useEffect(() => {
    if (!faceWork) return;
    const stop = new AbortController();
    void readFaces(stop.signal).then(() => {
      if (!stop.signal.aborted) setReading(null);
    });
    return () => stop.abort();
  }, [faceWork]);
  const statsOf = (guestId: string) => {
    const own = items.filter((i) => i.remote.guestId === guestId && !i.remote.trashedAt);
    return { count: own.length, size: own.reduce((n, i) => n + i.meta.s, 0) };
  };
  const people = [
    { id: OWNER_GUEST, name: t("drops.you") },
    ...drop.guests.map((g) => ({ id: g.id, name: g.label })),
  ];
  const guests = drop.guests.filter((g) => !g.revokedAt);
  return (
    <Screen
      title={drop.name}
      width="wide"
      actions={
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          {t("common.back")}
        </Button>
      }
    >
      <div className="grid gap-6">
        {closed ? (
          <section className="flex flex-wrap items-center gap-3 rounded-(--card-radius) bg-card p-4 shadow-(--shadow-card)">
            <p className="me-auto max-w-xl text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
              {t("drops.closedBody")}
            </p>
            <Button
              variant="outline"
              onClick={() =>
                void reopenDrop(drop)
                  .then(() => toast.success(t("drops.reopened")))
                  .catch((error: unknown) => toast.error(message(t, error)))
              }
            >
              {t("drops.reopen")}
            </Button>
          </section>
        ) : null}
        <section aria-labelledby="drop-people" className="grid gap-3" hidden={closed}>
          <div className="flex items-center gap-2">
            <h2 id="drop-people" className="text-lg font-bold">
              {t("drops.peopleTitle")}
            </h2>
            <Button className="ms-auto" onClick={() => setAdding(true)}>
              <UserPlus aria-hidden="true" />
              {t("drops.addPerson")}
            </Button>
          </div>
          {guests.length === 0 ? (
            <div className="grid justify-items-start gap-3 rounded-(--card-radius) bg-card p-4 shadow-(--shadow-card)">
              <p className="text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
                {t("drops.noPeople")}
              </p>
              <Button variant="outline" onClick={() => setAdding(true)}>
                <Link2 aria-hidden="true" />
                {t("drops.firstLink")}
              </Button>
            </div>
          ) : (
            <ul className="grid divide-y divide-border rounded-(--card-radius) bg-card shadow-(--shadow-card)">
              {guests.map((g) => (
                <li key={g.id} className="flex min-h-14 items-center gap-2 px-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-medium md:text-sm">{g.label}</span>
                    <span className="block text-xs text-muted-foreground nums">
                      {now > 0 && g.expiresAt < now
                        ? t("drops.expired")
                        : t("drops.until", { date: fmt.date(g.expiresAt), quota: formatBytes(g.quota) })}
                      {" · "}
                      {t("drops.files", { count: statsOf(g.id).count })}
                      {statsOf(g.id).count ? ` · ${formatBytes(statsOf(g.id).size)}` : ""}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("drops.copyLink", { name: g.label })}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(linkOf(drop, g, window.location.origin))
                        .then(() => toast.success(t("vault.copied")))
                    }
                  >
                    <Copy aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("drops.extend", { name: g.label })}
                    onClick={() => setExtending(g)}
                  >
                    <TimerReset aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("drops.revoke", { name: g.label })}
                    onClick={() =>
                      confirm.ask({
                        title: t("drops.revokeTitle", { name: g.label }),
                        body: t("drops.revokeBody"),
                        confirmLabel: t("drops.revokeConfirm"),
                        destructive: true,
                        onConfirm: () =>
                          revokeGuest(drop, g.id)
                            .then(() => void toast(t("drops.revoked", { name: g.label })))
                            .catch((error: unknown) => void toast.error(message(t, error))),
                      })
                    }
                  >
                    <UserMinus aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="drop-files" className="grid gap-3">
          <h2 id="drop-files" className="text-lg font-bold">
            {t("drops.filesTitle")}
          </h2>
          {loading ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("app.loading")}
            </p>
          ) : (
            <DropBrowser
              files={files}
              folders={folders.map((f) => ({ path: f.path, who: f.remote.guestId }))}
              people={people}
              zipName={drop.name}
              sending={upload.sending}
              left={upload.left}
              onStop={upload.stop}
              onResend={upload.resend}
              onGiveUp={upload.giveUp}
              load={load}
              open={open}
              {...(closed ? {} : { onSend: upload.send })}
              trash
              onCopy={(chosen) => void copy(chosen)}
              onNewFolder={async (path) => {
                await api.addFolder(newId(), await encryptJson(path, await dropKey(drop.ownerKey)));
                await refresh();
              }}
              onDelete={(file) => act(api.deleteFile(file.id))}
              onDeleteFolder={(path, inside, who) =>
                act(
                  (async () => {
                    for (const file of inside) await api.deleteFile(file.id);
                    for (const f of folders) {
                      const at = cleanPath(f.path);
                      if ((at === path || at.startsWith(`${path}/`)) && (!who || f.remote.guestId === who))
                        await api.deleteFolder(f.remote.id);
                    }
                  })(),
                )
              }
              onRestore={(file) => act(api.restoreFile(file.id))}
              onDeleteForever={(file) => act(api.deleteFile(file.id, true))}
            />
          )}
        </section>

        <section
          aria-labelledby="drop-public"
          className="grid gap-3 border-t border-border pt-4"
          hidden={closed}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="drop-public" className="text-lg font-bold">
              {t("drops.public")}
            </h2>
            <Button
              variant="outline"
              className="ms-auto"
              disabled={loading || !items.some((i) => !i.remote.trashedAt)}
              onClick={() => setPublishing(true)}
            >
              <Globe aria-hidden="true" />
              {t("drops.makePublic")}
            </Button>
          </div>
          <p className="max-w-2xl text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
            {t("drops.publicIntro")}
          </p>
          {reading && faceViews.length > 0 ? (
            <p role="status" className="flex items-center gap-2 text-sm nums">
              <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin text-primary" />
              {t("drops.facesReading", { done: reading.done, total: reading.total })}
            </p>
          ) : null}
          {views.length ? (
            <ul className="grid divide-y divide-border rounded-(--card-radius) bg-card shadow-(--shadow-card)">
              {views.map((v) => (
                <li key={v.id} className="flex min-h-14 items-center gap-2 px-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-medium md:text-sm">
                      {viewName(v)}
                    </span>
                    <span className="block text-xs text-muted-foreground nums">
                      {t("drops.publicUntil", { date: fmt.date(v.expiresAt) })}
                      {v.faces && features.faceSearch ? ` · ${t("drops.facesOn")}` : ""}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("drops.publicCopy", { name: viewName(v) })}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(viewLinkOf(drop, v, window.location.origin))
                        .then(() => toast.success(t("vault.copied")))
                    }
                  >
                    <Copy aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("drops.qr", { name: viewName(v) })}
                    onClick={() => setQr(viewLinkOf(drop, v, window.location.origin))}
                  >
                    <QrCode aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("drops.publicStop", { name: viewName(v) })}
                    onClick={() =>
                      confirm.ask({
                        title: t("drops.publicStopTitle"),
                        body: t("drops.publicStopBody"),
                        confirmLabel: t("drops.revokeConfirm"),
                        destructive: true,
                        onConfirm: () =>
                          revokeView(drop, v.id)
                            .then(() => void toast(t("drops.publicStopped")))
                            .catch((error: unknown) => void toast.error(message(t, error))),
                      })
                    }
                  >
                    <Link2Off aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="grid justify-items-start gap-2 border-t border-border pt-4" hidden={closed}>
          <Button variant="ghost" className="text-destructive" onClick={() => setClosing(true)}>
            {t("drops.close")}
          </Button>
        </section>
      </div>

      <AddPersonDialog
        drop={drop}
        open={adding}
        onOpenChange={setAdding}
        onLink={(url) => {
          setAdding(false);
          setLink(url);
        }}
      />
      {confirm.dialog}
      {qr ? <QrDialog url={qr} name={drop.name} onClose={() => setQr(null)} /> : null}
      {extending ? <ExtendDialog drop={drop} guest={extending} onClose={() => setExtending(null)} /> : null}
      {publishing ? (
        <PublicDialog
          drop={drop}
          items={items}
          onClose={() => setPublishing(false)}
          onLink={(url) => {
            setPublishing(false);
            setPublicLink(url);
          }}
        />
      ) : null}
      <Dialog open={publicLink !== null} onOpenChange={(o) => !o && setPublicLink(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("drops.public")}</DialogTitle>
            <DialogDescription>{t("drops.publicLinkBody")}</DialogDescription>
          </DialogHeader>
          <p className="rounded-(--control-radius) bg-muted p-3 font-mono text-xs break-all">{publicLink}</p>
          {reading ? (
            <p role="status" className="text-sm nums">
              {t("drops.facesReading", { done: reading.done, total: reading.total })}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setQr(publicLink);
                setPublicLink(null);
              }}
            >
              <QrCode aria-hidden="true" />
              {t("drops.qrTitle")}
            </Button>
            <Button
              onClick={() => {
                if (!publicLink) return;
                void navigator.clipboard.writeText(publicLink).then(() => toast.success(t("vault.copied")));
              }}
            >
              <Link2 aria-hidden="true" />
              {t("vault.copy")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={link !== null} onOpenChange={(o) => !o && setLink(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("drops.linkTitle")}</DialogTitle>
            <DialogDescription>{t("drops.linkBody")}</DialogDescription>
          </DialogHeader>
          <p className="rounded-(--control-radius) bg-muted p-3 font-mono text-xs break-all">{link}</p>
          <DialogFooter>
            <Button
              onClick={() => {
                if (!link) return;
                void navigator.clipboard.writeText(link).then(() => toast.success(t("vault.copied")));
              }}
            >
              <Link2 aria-hidden="true" />
              {t("vault.copy")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={closing} onOpenChange={setClosing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("drops.close")}</DialogTitle>
            <DialogDescription>{t("drops.closeBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClosing(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                void closeDrop(drop)
                  .then(() => {
                    setClosing(false);
                    onBack();
                  })
                  .catch((error: unknown) => toast.error(message(t, error)))
              }
            >
              {t("drops.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}

function AddPersonDialog({
  drop,
  open,
  onOpenChange,
  onLink,
}: {
  drop: DropEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLink: (url: string) => void;
}) {
  const t = useT();
  const [label, setLabel] = useState("");
  const [days, setDays] = useState<string>(String(GUEST_DAYS[1]));
  const [quota, setQuota] = useState<string>(String(GUEST_QUOTAS_GB[1]));
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    try {
      const url = await addGuest(
        drop,
        { label, days: Number(days), quotaGb: Number(quota), password },
        window.location.origin,
      );
      setLabel("");
      setPassword("");
      onLink(url);
    } catch (error) {
      toast.error(message(t, error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("drops.addPerson")}</DialogTitle>
          <DialogDescription>{t("drops.addPersonBody")}</DialogDescription>
        </DialogHeader>
        <form id="add-person" onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="person-name">{t("drops.personName")}</Label>
            <Input
              id="person-name"
              value={label}
              onChange={(e) => setLabel(e.currentTarget.value)}
              maxLength={80}
            />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">{t("drops.linkFor")}</span>
            <Segmented
              label={t("drops.linkFor")}
              value={days}
              onChange={setDays}
              options={GUEST_DAYS.map((d) => ({ value: String(d), label: t("drops.days", { count: d }) }))}
            />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">{t("drops.space")}</span>
            <Segmented
              label={t("drops.space")}
              value={quota}
              onChange={setQuota}
              options={GUEST_QUOTAS_GB.map((g) => ({ value: String(g), label: `${String(g)} GB` }))}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="person-password">{t("drops.password")}</Label>
            <Input
              id="person-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
            <p className="text-xs text-muted-foreground">{t("drops.passwordHint")}</p>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="add-person" disabled={busy || !label.trim()} aria-busy={busy}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("drops.makeLink")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** More days from today, or more space, for a link that is already out. */
function ExtendDialog({
  drop,
  guest,
  onClose,
}: {
  drop: DropEntry;
  guest: DropGuestEntry;
  onClose: () => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const [days, setDays] = useState<string>(String(GUEST_DAYS[1]));
  const [quota, setQuota] = useState<string>(String(guest.quota));
  const [busy, setBusy] = useState(false);
  const GB = 1024 ** 3;
  // Its space now, and the usual sizes above it: less would lock out what is there.
  const spaces = [...new Set([guest.quota, ...GUEST_QUOTAS_GB.map((g) => g * GB)])].filter(
    (q) => q >= guest.quota,
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const expiresAt = Math.max(guest.expiresAt, Date.now() + Number(days) * DAY);
      await extendGuest(drop, guest.id, { expiresAt, quota: Number(quota) });
      toast.success(t("drops.extended", { name: guest.label, date: fmt.date(expiresAt) }));
      onClose();
    } catch (error) {
      toast.error(message(t, error));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("drops.extend", { name: guest.label })}</DialogTitle>
          <DialogDescription>{t("drops.extendBody")}</DialogDescription>
        </DialogHeader>
        <form id="extend-guest" onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-2">
            <span className="text-sm font-medium">{t("drops.extendFor")}</span>
            <Segmented
              label={t("drops.extendFor")}
              value={days}
              onChange={setDays}
              options={GUEST_DAYS.map((d) => ({ value: String(d), label: t("drops.days", { count: d }) }))}
            />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">{t("drops.space")}</span>
            <Segmented
              label={t("drops.space")}
              value={quota}
              onChange={setQuota}
              options={spaces.map((q) => ({ value: String(q), label: formatBytes(q) }))}
            />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="extend-guest" disabled={busy} aria-busy={busy}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("drops.extendDo")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PublicDialog({
  drop,
  items,
  onClose,
  onLink,
}: {
  drop: DropEntry;
  items: readonly DropItem[];
  onClose: () => void;
  onLink: (url: string) => void;
}) {
  const t = useT();
  const [what, setWhat] = useState<"all" | "folders">("all");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [days, setDays] = useState<string>(String(GUEST_DAYS[1]));
  const [password, setPassword] = useState("");
  const [faces, setFaces] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = items.filter((i) => !i.remote.trashedAt);
  // Every folder with files in it, and the folders around those.
  const folders = [
    ...new Set(
      live.flatMap((i) => {
        const parts = i.meta.p ? i.meta.p.split("/") : [];
        return parts.length ? parts.map((_, n) => parts.slice(0, n + 1).join("/")) : [""];
      }),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const picked = live.filter((i) =>
    [...chosen].some((f) => (f === "" ? i.meta.p === "" : i.meta.p === f || i.meta.p.startsWith(`${f}/`))),
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const input: NewView = {
        days: Number(days),
        password,
        ...(faces ? { faces: true } : {}),
        ...(what === "folders"
          ? {
              chosen: {
                folders: [...chosen],
                files: picked.map((i) => ({ id: i.remote.id, guestId: i.remote.guestId })),
              },
            }
          : {}),
      };
      onLink(await addView(drop, input, window.location.origin));
    } catch (error) {
      toast.error(message(t, error));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("drops.makePublic")}</DialogTitle>
          <DialogDescription>{t("drops.publicIntro")}</DialogDescription>
        </DialogHeader>
        <form id="public-link" onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-2">
            <Label>{t("drops.publicWhat")}</Label>
            <Segmented
              label={t("drops.publicWhat")}
              value={what}
              onChange={setWhat}
              options={[
                { value: "all", label: t("drops.publicAll") },
                { value: "folders", label: t("drops.publicFolders") },
              ]}
            />
          </div>
          {what === "folders" ? (
            <fieldset className="grid gap-2">
              <legend className="sr-only">{t("drops.publicFolders")}</legend>
              <div className="grid max-h-48 gap-1 overflow-y-auto">
                {folders.map((folder) => (
                  <Label key={folder || "(root)"} className="flex min-h-9 items-center gap-2 font-normal">
                    <Checkbox
                      checked={chosen.has(folder)}
                      onCheckedChange={(on) =>
                        setChosen((old) => {
                          const next = new Set(old);
                          if (on) next.add(folder);
                          else next.delete(folder);
                          return next;
                        })
                      }
                    />
                    <span className="min-w-0 truncate">{folder || t("drops.publicRoot")}</span>
                  </Label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t("drops.publicSnapshot")}</p>
            </fieldset>
          ) : null}
          <div className="grid gap-2">
            <Label>{t("drops.linkFor")}</Label>
            <Segmented
              label={t("drops.linkFor")}
              value={days}
              onChange={setDays}
              options={GUEST_DAYS.map((d) => ({ value: String(d), label: t("drops.days", { count: d }) }))}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="public-password">{t("drops.password")}</Label>
            <Input
              id="public-password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              maxLength={100}
            />
          </div>
          {features.faceSearch ? (
            <div className="grid gap-1">
              <Label className="flex min-h-9 items-center gap-2 font-normal">
                <Checkbox checked={faces} onCheckedChange={(on) => setFaces(on)} />
                {t("drops.faces")}
              </Label>
              <p className="text-xs text-pretty text-muted-foreground">{t("drops.facesHint")}</p>
            </div>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form="public-link"
            disabled={busy || (what === "folders" && picked.length === 0)}
            aria-busy={busy}
          >
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("drops.makeLink")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
