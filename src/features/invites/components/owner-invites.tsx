"use client";

import { Copy, Ellipsis, KeyRound, Loader2, Pencil, Send, Ticket, Trash2, UserRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirm } from "@/components/app/confirm-dialog";
import { ListGroup } from "@/components/app/list-group";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActionMenu, type Action } from "@/components/ui/action-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import {
  appUrl,
  createInvites,
  InviteApiError,
  inviteStatus,
  isOwner,
  listInvites,
  revokeInvite,
  updateInviteNote,
  type InviteInfo,
} from "../api";
import { clearOwnerKey, setOwnerKey, useOwnerKey } from "../owner-key";

const COUNTS = ["1", "3", "5", "10"] as const;
const USES = ["1", "5", "20"] as const;

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; invites: InviteInfo[] };

/** Settings section for the owner: make, send and revoke beta invite codes. */
export function OwnerInvites() {
  const t = useT();
  const key = useOwnerKey();

  return key ? (
    <InviteManager key={key} ownerKey={key} />
  ) : (
    <ListGroup title={t("invites.title")} note={t("invites.intro")}>
      <div className="p-4">
        <OwnerKeyForm />
      </div>
    </ListGroup>
  );
}

function OwnerKeyForm() {
  const t = useT();
  const [value, setValue] = useState("");
  const [checking, setChecking] = useState(false);
  const [wrong, setWrong] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = value.trim();
    if (!clean) return;
    setChecking(true);
    setWrong(false);
    try {
      await listInvites(clean);
      setOwnerKey(clean);
    } catch (error) {
      if (error instanceof InviteApiError && error.reason === "forbidden") setWrong(true);
      else toast.error(t("invites.loadError"));
    } finally {
      setChecking(false);
    }
  };

  return (
    <form className="grid gap-2" onSubmit={(e) => void submit(e)}>
      <Label htmlFor="owner-key">{t("invites.keyLabel")}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="owner-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={wrong || undefined}
          aria-describedby="owner-key-help"
          className="min-w-0 flex-1 font-mono"
        />
        <Button type="submit" disabled={checking || !value.trim()}>
          {checking ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <KeyRound aria-hidden="true" />
          )}
          {t("invites.keySave")}
        </Button>
      </div>
      <p id="owner-key-help" className={cn("text-xs", wrong ? "text-destructive" : "text-muted-foreground")}>
        {wrong ? t("invites.keyWrong") : t("invites.keyHelp")}
      </p>
    </form>
  );
}

function InviteManager({ ownerKey }: { ownerKey: string }) {
  const t = useT();
  const confirm = useConfirm();
  const ago = useRelativeTime();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [count, setCount] = useState<(typeof COUNTS)[number]>("1");
  const [uses, setUses] = useState<(typeof USES)[number]>("1");
  const [note, setNote] = useState("");
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<string[]>([]);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ code: string; note: string } | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [menu, setMenu] = useState<{ invite: InviteInfo; anchor: Element } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const refresh = async () => {
    try {
      setLoad({ state: "ready", invites: await listInvites(ownerKey) });
    } catch (error) {
      if (error instanceof InviteApiError && error.reason === "forbidden") clearOwnerKey();
      else setLoad({ state: "error" });
    }
  };

  useEffect(() => {
    let live = true;
    listInvites(ownerKey).then(
      (invites) => live && setLoad({ state: "ready", invites }),
      (error: unknown) => {
        if (!live) return;
        if (error instanceof InviteApiError && error.reason === "forbidden") clearOwnerKey();
        else setLoad({ state: "error" });
      },
    );
    return () => {
      live = false;
    };
  }, [ownerKey]);

  const saveNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingNote(true);
    try {
      await updateInviteNote(ownerKey, editing.code, editing.note);
      setEditing(null);
      toast.success(t("invites.noteSaved"));
      await refresh();
    } catch (error) {
      if (error instanceof InviteApiError && error.reason === "forbidden") clearOwnerKey();
      else toast.error(t("invites.loadError"));
    } finally {
      setSavingNote(false);
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const codes = await createInvites(ownerKey, { count: Number(count), maxUses: Number(uses), note });
      setFresh(codes);
      setNote("");
      toast.success(t("invites.created", { count: codes.length }));
      await refresh();
    } catch {
      toast.error(t("invites.loadError"));
    } finally {
      setCreating(false);
    }
  };

  const message = (code: string) => t("invites.message", { url: appUrl(), code });

  const copy = async (code: string) => {
    await navigator.clipboard.writeText(message(code));
    toast.success(t("invites.copied"));
  };

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  /** The phone's share sheet where there is one, else the clipboard. */
  const send = (code: string) =>
    canShare ? navigator.share({ text: message(code) }).catch(() => undefined) : copy(code);

  const revoke = async (code: string) => {
    try {
      await revokeInvite(ownerKey, code);
      toast.success(t("invites.revoked"));
      setFresh((list) => list.filter((c) => c !== code));
    } catch (error) {
      if (!(error instanceof InviteApiError && error.reason === "not_found")) {
        toast.error(t("invites.loadError"));
        return;
      }
    }
    await refresh();
  };

  const usesLabel = (n: string) =>
    n === "1" ? t("invites.usesOne") : t("invites.usesMany", { count: Number(n) });

  const menuActions = (invite: InviteInfo): Action[] => [
    ...(inviteStatus(invite) === "full"
      ? []
      : [
          { key: "copy", label: t("invites.copy"), icon: Copy, onSelect: () => void copy(invite.code) },
          ...(canShare
            ? [{ key: "send", label: t("invites.send"), icon: Send, onSelect: () => void send(invite.code) }]
            : []),
        ]),
    {
      key: "note",
      label: t("invites.noteEdit"),
      icon: Pencil,
      onSelect: () => setEditing({ code: invite.code, note: invite.note ?? "" }),
    },
    {
      key: "revoke",
      label: t("invites.revoke"),
      icon: Trash2,
      destructive: true,
      divide: true,
      onSelect: () => setRevoking(invite.code),
    },
  ];

  const moreButton = (invite: InviteInfo) => (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground"
      aria-label={`${t("common.more")}: ${invite.code}`}
      onClick={(e) => {
        setMenu({ invite, anchor: e.currentTarget });
        setMenuOpen(true);
      }}
    >
      <Ellipsis aria-hidden="true" />
    </Button>
  );

  const invites = load.state === "ready" ? load.invites : [];
  const ready = invites.filter((i) => inviteStatus(i) !== "full");
  const used = invites.filter((i) => inviteStatus(i) === "full");

  return (
    <div className="grid gap-6">
      <ListGroup title={t("invites.title")} note={t("invites.intro")}>
        <form className="grid gap-4 p-4" onSubmit={(e) => void create(e)}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("invites.count")}</span>
              <Segmented
                label={t("invites.count")}
                value={count}
                options={COUNTS.map((c) => ({ value: c, label: c }))}
                onChange={setCount}
                className="nums"
              />
            </div>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("invites.uses")}</span>
              <Segmented
                label={t("invites.uses")}
                value={uses}
                options={USES.map((u) => ({ value: u, label: usesLabel(u) }))}
                onChange={setUses}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invite-note">{t("invites.note")}</Label>
            <Input
              id="invite-note"
              value={note}
              maxLength={200}
              placeholder={t("invites.notePlaceholder")}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="lg"
            disabled={creating}
            className="w-full sm:w-auto sm:justify-self-start"
          >
            {creating ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Ticket aria-hidden="true" />
            )}
            {t("invites.create")}
          </Button>
        </form>
        {fresh.length ? (
          <div className="grid gap-1 bg-tint p-4" aria-live="polite">
            <p className="text-sm font-medium">{t("invites.created", { count: fresh.length })}</p>
            <ul className="grid">
              {fresh.map((code) => (
                <li key={code} className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[0.9375rem] whitespace-nowrap select-all">{code}</span>
                  <Button variant="outline" size="sm" onClick={() => void send(code)}>
                    {canShare ? <Send aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    {canShare ? t("invites.share") : t("invites.copyShort")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </ListGroup>

      {load.state === "loading" ? (
        <ListGroup title={t("invites.list")}>
          <InviteListSkeleton />
        </ListGroup>
      ) : load.state === "error" ? (
        <ListGroup title={t("invites.list")}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="text-destructive">{t("invites.loadError")}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("invites.retry")}
            </Button>
          </div>
        </ListGroup>
      ) : invites.length === 0 ? (
        <ListGroup title={t("invites.list")}>
          <p className="px-4 py-3.5 text-sm text-muted-foreground">{t("invites.empty")}</p>
        </ListGroup>
      ) : (
        <>
          {ready.length ? (
            <ListGroup title={t("invites.ready")}>
              <ul className="divide-y">
                {ready.map((invite) => (
                  <li key={invite.code} className="flex min-h-15 items-center gap-2 py-2 pr-2 pl-4">
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="font-mono text-[0.9375rem] whitespace-nowrap md:text-sm">
                        {invite.code}
                      </span>
                      <span className="truncate text-[0.8125rem] text-muted-foreground md:text-xs">
                        {[
                          invite.note,
                          invite.uses > 0
                            ? t("invites.usedOf", { uses: invite.uses, max: invite.maxUses })
                            : invite.maxUses > 1
                              ? usesLabel(String(invite.maxUses))
                              : null,
                          ago(invite.createdAt),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`${canShare ? t("invites.send") : t("invites.copy")}: ${invite.code}`}
                      onClick={() => void send(invite.code)}
                    >
                      {canShare ? <Send aria-hidden="true" /> : <Copy aria-hidden="true" />}
                      {canShare ? t("invites.share") : t("invites.copyShort")}
                    </Button>
                    {moreButton(invite)}
                  </li>
                ))}
              </ul>
            </ListGroup>
          ) : null}
          {used.length ? (
            <ListGroup title={t("invites.usedList")}>
              <ul className="divide-y">
                {used.map((invite) => {
                  const last = invite.members.at(-1);
                  return (
                    <li key={invite.code} className="flex min-h-15 items-center gap-3 py-2 pr-2 pl-4">
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint text-primary">
                        <UserRound aria-hidden="true" className="size-4.5" />
                      </span>
                      <div className="grid min-w-0 flex-1 gap-0.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[0.9375rem] font-medium md:text-sm">
                            {invite.members.length
                              ? invite.members
                                  .map((m) => m.name ?? t("invites.memberUnknown", { id: m.id }))
                                  .join(", ")
                              : t("invites.full")}
                          </span>
                          {invite.members.some((m) => isOwner(m.id)) ? (
                            <Badge variant="secondary">{t("invites.you")}</Badge>
                          ) : null}
                        </span>
                        <span className="truncate text-[0.8125rem] text-muted-foreground md:text-xs">
                          {[
                            last?.joinedAt ? t("invites.joined", { when: ago(last.joinedAt) }) : null,
                            invite.note,
                            invite.code,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      {moreButton(invite)}
                    </li>
                  );
                })}
              </ul>
            </ListGroup>
          ) : null}
        </>
      )}

      <Button
        variant="ghost"
        size="sm"
        className="justify-self-start text-muted-foreground"
        onClick={() =>
          confirm.ask({
            title: t("invites.keyForgetTitle"),
            body: t("invites.keyForgetBody"),
            confirmLabel: t("invites.keyForgetYes"),
            destructive: true,
            onConfirm: clearOwnerKey,
          })
        }
      >
        <KeyRound aria-hidden="true" />
        {t("invites.keyForget")}
      </Button>
      {confirm.dialog}

      <ActionMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={menu?.anchor ?? null}
        title={menu?.invite.code ?? ""}
        actions={menu ? menuActions(menu.invite) : []}
      />

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("invites.noteEdit")}</DialogTitle>
            <DialogDescription className="font-mono">{editing?.code}</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(e) => void saveNote(e)}>
            <Input
              autoFocus
              value={editing?.note ?? ""}
              maxLength={200}
              aria-label={t("invites.note")}
              placeholder={t("invites.notePlaceholder")}
              onChange={(e) => editing && setEditing({ code: editing.code, note: e.target.value })}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                {t("invites.noteCancel")}
              </Button>
              <Button type="submit" disabled={savingNote}>
                {savingNote ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("invites.noteSave")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("invites.revokeTitle", { code: revoking ?? "" })}
        body={t("invites.revokeBody")}
        confirmLabel={t("invites.revoke")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={async () => {
          if (revoking) await revoke(revoking);
          setRevoking(null);
        }}
      />
    </div>
  );
}

function InviteListSkeleton() {
  return (
    <ul className="grid divide-y" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex min-h-15 items-center gap-3 px-4 py-2">
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-8 w-20 rounded-(--control-radius)" />
        </li>
      ))}
    </ul>
  );
}
