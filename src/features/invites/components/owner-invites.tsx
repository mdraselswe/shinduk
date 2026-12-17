"use client";

import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Pencil,
  Send,
  Ticket,
  Trash2,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

  return (
    <section className="grid gap-4 rounded-2xl border bg-card p-5 shadow-(--shadow-card)">
      <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
        <UserPlus aria-hidden="true" className="size-5 text-primary" />
        {t("invites.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("invites.intro")}</p>
      {key ? <InviteManager key={key} ownerKey={key} /> : <OwnerKeyForm />}
    </section>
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
  const ago = useRelativeTime();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [count, setCount] = useState<string>("1");
  const [uses, setUses] = useState<string>("1");
  const [note, setNote] = useState("");
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<string[]>([]);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ code: string; note: string } | null>(null);
  const [savingNote, setSavingNote] = useState(false);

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

  const send = (code: string) => navigator.share({ text: message(code) }).catch(() => undefined);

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
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const actions = (code: string) => (
    <div className="flex shrink-0 gap-1">
      <Button variant="ghost" size="icon-sm" aria-label={t("invites.copy")} onClick={() => void copy(code)}>
        <Copy aria-hidden="true" />
      </Button>
      {canShare ? (
        <Button variant="ghost" size="icon-sm" aria-label={t("invites.send")} onClick={() => void send(code)}>
          <Send aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="grid gap-5">
      <form className="grid gap-3 sm:grid-cols-[auto_auto_1fr]" onSubmit={(e) => void create(e)}>
        <div className="grid gap-1.5">
          <Label id="invite-count">{t("invites.count")}</Label>
          <Select
            items={Object.fromEntries(COUNTS.map((c) => [c, c]))}
            value={count}
            onValueChange={(v) => v && setCount(v)}
          >
            <SelectTrigger aria-labelledby="invite-count" className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COUNTS.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label id="invite-uses">{t("invites.uses")}</Label>
          <Select
            items={Object.fromEntries(USES.map((u) => [u, usesLabel(u)]))}
            value={uses}
            onValueChange={(v) => v && setUses(v)}
          >
            <SelectTrigger aria-labelledby="invite-uses" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {USES.map((u) => (
                <SelectItem key={u} value={u}>
                  {usesLabel(u)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
        <Button type="submit" disabled={creating} className="sm:col-span-3 sm:justify-self-start">
          {creating ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Ticket aria-hidden="true" />}
          {t("invites.create")}
        </Button>
      </form>

      {fresh.length ? (
        <div className="grid gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3" aria-live="polite">
          <p className="text-sm font-medium">{t("invites.created", { count: fresh.length })}</p>
          <ul className="grid gap-1">
            {fresh.map((code) => (
              <li key={code} className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm select-all">{code}</span>
                {actions(code)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-2">
        <h3 className="text-sm font-medium">{t("invites.list")}</h3>
        {load.state === "loading" ? (
          <InviteListSkeleton />
        ) : load.state === "error" ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-destructive">{t("invites.loadError")}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("invites.retry")}
            </Button>
          </div>
        ) : load.invites.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("invites.empty")}</p>
        ) : (
          <ul className="grid divide-y rounded-xl border">
            {load.invites.map((invite) => {
              const status = inviteStatus(invite);
              return (
                <li key={invite.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="font-mono text-sm">{invite.code}</span>
                    {editing?.code === invite.code ? (
                      <form className="flex items-center gap-1" onSubmit={(e) => void saveNote(e)}>
                        <Input
                          autoFocus
                          value={editing.note}
                          maxLength={200}
                          aria-label={`${t("invites.note")} ${invite.code}`}
                          placeholder={t("invites.notePlaceholder")}
                          onChange={(e) => setEditing({ code: invite.code, note: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setEditing(null);
                          }}
                          className="h-8"
                        />
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon-sm"
                          disabled={savingNote}
                          aria-label={t("invites.noteSave")}
                        >
                          {savingNote ? (
                            <Loader2 aria-hidden="true" className="animate-spin" />
                          ) : (
                            <Check aria-hidden="true" />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("invites.noteCancel")}
                          onClick={() => setEditing(null)}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </form>
                    ) : (
                      <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                        <span className="truncate">
                          {[invite.note, ago(invite.createdAt)].filter(Boolean).join(" · ")}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`${t("invites.noteEdit")} ${invite.code}`}
                          onClick={() => setEditing({ code: invite.code, note: invite.note ?? "" })}
                        >
                          <Pencil aria-hidden="true" />
                        </Button>
                      </span>
                    )}
                  </div>
                  <Badge
                    variant={status === "unused" ? "secondary" : status === "full" ? "outline" : "default"}
                  >
                    {status === "unused"
                      ? t("invites.unused")
                      : invite.maxUses === 1
                        ? t("invites.full")
                        : t("invites.usedOf", { uses: invite.uses, max: invite.maxUses })}
                  </Badge>
                  {status !== "full" ? actions(invite.code) : null}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${t("invites.revoke")} ${invite.code}`}
                    onClick={() => setRevoking(invite.code)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                  {invite.members.length ? (
                    <ul className="grid w-full gap-1 border-t pt-2" aria-label={t("invites.members")}>
                      {invite.members.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                          <UserRound
                            aria-hidden="true"
                            className="size-3.5 shrink-0 self-center text-primary"
                          />
                          <span className="font-medium">
                            {m.name ?? t("invites.memberUnknown", { id: m.id })}
                          </span>
                          {m.username ? <span className="text-muted-foreground">@{m.username}</span> : null}
                          {isOwner(m.id) ? <Badge variant="secondary">{t("invites.you")}</Badge> : null}
                          {m.joinedAt ? (
                            <span className="text-xs text-muted-foreground">
                              {t("invites.joined", { when: ago(m.joinedAt) })}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Button variant="ghost" size="sm" className="justify-self-start" onClick={clearOwnerKey}>
        <KeyRound aria-hidden="true" />
        {t("invites.keyForget")}
      </Button>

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
    <ul className="grid divide-y rounded-xl border" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex items-center gap-3 px-3 py-2.5">
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
        </li>
      ))}
    </ul>
  );
}
