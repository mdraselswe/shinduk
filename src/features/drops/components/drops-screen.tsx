"use client";

import { ArrowLeft, Copy, FolderInput, Link2, Loader2, Plus, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useEffectEvent, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Screen } from "@/components/app/screen";
import { Button } from "@/components/ui/button";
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
import { formatBytes, useLive, type DropEntry } from "@/features/library";
import { ensureDeviceSource, queuePicked, uploadEngine } from "@/features/uploader";
import { useFormatter, useT } from "@/i18n/client";
import { encryptJson } from "@/lib/crypto";
import { dropKey, newId } from "../drop-link";
import { fetchFile, fetchThumb, sendFiles, type Outgoing, type SendProgress } from "../drop-transfer";
import {
  addGuest,
  closeDrop,
  createDrop,
  GUEST_DAYS,
  GUEST_QUOTAS_GB,
  linkOf,
  listDrops,
  ownerApi,
  ownerFiles,
  revokeGuest,
  type DropItem,
} from "../drops-owner";
import { DropBrowser, type BrowserFile } from "./drop-browser";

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
                  <FolderInput aria-hidden="true" className="size-6 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-semibold md:text-sm">
                      {drop.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t("drops.people", { count: drop.guests.filter((g) => !g.revokedAt).length })}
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

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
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
  const [folders, setFolders] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState<SendProgress | null>(null);
  const [adding, setAdding] = useState(startAdding);
  const [link, setLink] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const api = ownerApi(drop);

  const show = (listing: Awaited<ReturnType<typeof ownerFiles>>) => {
    setItems(listing.items.sort((a, b) => b.remote.createdAt - a.remote.createdAt));
    setFolders(listing.folders.map((f) => f.path));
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

  const byId = new Map(items.map((i) => [i.remote.id, i]));
  const files: BrowserFile[] = items.map((i) => ({
    id: i.remote.id,
    name: i.meta.n,
    folder: i.meta.p,
    type: i.meta.t,
    size: i.meta.s,
    modified: i.meta.m,
    createdAt: i.remote.createdAt,
    from: i.from ?? t("drops.you"),
    trashed: Boolean(i.remote.trashedAt),
    thumb: i.remote.hasThumb ? () => fetchThumb(api, i.remote.id, i.key) : null,
  }));

  const onSend = (chosen: Outgoing[]) => {
    setSending({ done: 0, total: 1, files: chosen.length, sent: 0 });
    void dropKey(drop.ownerKey)
      .then((key) => sendFiles(api, key, chosen, setSending))
      .then((n) => toast.success(t("drops.sent", { count: n })))
      .catch((error: unknown) => toast.error(message(t, error)))
      .finally(() => {
        setSending(null);
        void refresh();
      });
  };

  const copy = async (chosen: BrowserFile[]) => {
    const id = toast.loading(t("drops.copying", { count: chosen.length }));
    try {
      const source = await ensureDeviceSource("device", t("upload.source.phone"));
      const picked: File[] = [];
      for (const f of chosen) {
        const item = byId.get(f.id);
        if (!item) continue;
        const blob = await fetchFile(api, item.remote, item.key, item.meta.t);
        picked.push(new File([blob], item.meta.n, { type: item.meta.t, lastModified: item.meta.m }));
      }
      const { queued, already } = await queuePicked(source.id, [
        { folder: `${t("drops.libraryFolder")}/${drop.name}`, files: picked },
      ]);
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
        <section aria-labelledby="drop-people" className="grid gap-3">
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
                      {t("drops.until", { date: fmt.date(g.expiresAt), quota: formatBytes(g.quota) })}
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
                    aria-label={t("drops.revoke", { name: g.label })}
                    onClick={() =>
                      void revokeGuest(drop, g.id)
                        .then(() => toast(t("drops.revoked", { name: g.label })))
                        .catch((error: unknown) => toast.error(message(t, error)))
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
              folders={folders}
              sending={sending}
              onSend={onSend}
              trash
              onCopy={(chosen) => void copy(chosen)}
              onNewFolder={async (path) => {
                await api.addFolder(newId(), await encryptJson(path, await dropKey(drop.ownerKey)));
                await refresh();
              }}
              onDownload={(file) => {
                const item = byId.get(file.id);
                if (!item) return;
                const id = toast.loading(t("files.downloading", { name: file.name }));
                void fetchFile(api, item.remote, item.key, item.meta.t)
                  .then((blob) => {
                    save(blob, file.name);
                    toast.success(t("files.downloaded", { name: file.name }), { id });
                  })
                  .catch(() => toast.error(t("files.downloadFailed"), { id }));
              }}
              onDelete={(file) =>
                void api
                  .deleteFile(file.id)
                  .then(refresh)
                  .catch((error: unknown) => toast.error(message(t, error)))
              }
              onRestore={(file) =>
                void api
                  .restoreFile(file.id)
                  .then(refresh)
                  .catch((error: unknown) => toast.error(message(t, error)))
              }
              onDeleteForever={(file) =>
                void api
                  .deleteFile(file.id, true)
                  .then(refresh)
                  .catch((error: unknown) => toast.error(message(t, error)))
              }
            />
          )}
        </section>

        <section className="grid justify-items-start gap-2 border-t border-border pt-4">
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
