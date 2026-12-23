"use client";

import { Loader2, LockKeyhole } from "lucide-react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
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
import { ROUTES } from "@/config/routes";
import { SelectionToolsContext, useSelectionTools, type SelectionTools } from "@/features/files";
import type { FileEntry } from "@/features/library";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { moveToVault, planMove, type MovePlan } from "../move-to-vault";
import { isVaultUnlocked, unlockVault, vaultExists, vaultStore } from "../vault-store";

/**
 * Wrap a screen with a selection bar in this: its selection gets "Move to
 * vault". Tools from an outer wrapper (Albums) are kept.
 */
export function VaultTools({ children }: { children: ReactNode }) {
  const t = useT();
  const outer = useSelectionTools();
  const [picked, setPicked] = useState<readonly FileEntry[] | null>(null);
  const tools: SelectionTools = (entries, clear) => {
    const before = outer?.(entries, clear) ?? [];
    if (!entries.some((f) => !f.vault)) return before;
    return [
      ...before,
      {
        key: "vault",
        label: t("vaultMove.short"),
        icon: LockKeyhole,
        onSelect: () => {
          setPicked(entries);
          clear();
        },
      },
    ];
  };
  return (
    <SelectionToolsContext value={tools}>
      {children}
      {picked ? <MoveDialog entries={picked} onClose={() => setPicked(null)} /> : null}
    </SelectionToolsContext>
  );
}

function MoveDialog({ entries, onClose }: { entries: readonly FileEntry[]; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const unlocked = useSyncExternalStore(vaultStore.subscribe, isVaultUnlocked, () => false);
  const [exists, setExists] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([vaultExists(), planMove(entries)]).then(([has, next]) => {
      if (!live) return;
      setExists(has);
      setPlan(next);
    });
    return () => {
      live = false;
    };
  }, [entries]);

  const copies = plan ? plan.groups.reduce((n, g) => n + g.length, 0) : 0;
  const files = plan?.groups.length ?? 0;

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setWrong(false);
    try {
      await unlockVault({ password });
      setPassword("");
    } catch {
      setWrong(true);
    } finally {
      setBusy(false);
    }
  };

  const move = async () => {
    if (!plan) return;
    setBusy(true);
    const id = toast.loading(t("vaultMove.preparing", { done: 0, count: files }));
    try {
      const { queued, damaged } = await moveToVault(plan, t("upload.source.vault"), (done, total) =>
        toast.loading(t("vaultMove.preparing", { done, count: total }), { id }),
      );
      if (queued) toast.success(t("vaultMove.queued", { count: queued }), { id });
      if (damaged) toast.error(t("vaultMove.damaged", { count: damaged }), queued ? {} : { id });
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message === "vault-locked"
          ? t("upload.err.vault-locked")
          : t("common.error", { error: error instanceof Error ? error.message : String(error) }),
        { id },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("vaultMove.title")}</DialogTitle>
          <DialogDescription>
            {plan ? t("vaultMove.body", { count: files }) : t("app.loading")}
          </DialogDescription>
        </DialogHeader>
        {plan && copies > files ? (
          <p className="text-[0.9375rem] text-pretty md:text-sm">
            {t("vaultMove.copies", { count: copies - files })}
          </p>
        ) : null}
        {plan?.left ? (
          <p className="text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
            {t("vaultMove.left", { count: plan.left })}
          </p>
        ) : null}
        <ul className="grid list-disc gap-1.5 ps-5 text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
          <li>{t("vaultMove.device")}</li>
          <li>{t("vaultMove.already")}</li>
        </ul>
        {exists === false ? (
          <p className="text-[0.9375rem] text-pretty md:text-sm">{t("vaultMove.noVault")}</p>
        ) : exists && !unlocked ? (
          <form id="vault-move-unlock" onSubmit={(e) => void unlock(e)} className="grid gap-2">
            <Label htmlFor="vault-move-password">{t("vault.password")}</Label>
            <Input
              id="vault-move-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              aria-invalid={wrong || undefined}
              aria-describedby={wrong ? "vault-move-wrong" : undefined}
            />
            {wrong ? (
              <p id="vault-move-wrong" className="text-sm text-destructive">
                {t("vault.wrongPassword")}
              </p>
            ) : null}
          </form>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          {exists === false ? (
            <Button onClick={() => router.push(localeHref(locale, ROUTES.vault) as Route)}>
              {t("vaultMove.setUp")}
            </Button>
          ) : exists && !unlocked ? (
            <Button type="submit" form="vault-move-unlock" disabled={busy || !password} aria-busy={busy}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("vault.unlock")}
            </Button>
          ) : (
            <Button onClick={() => void move()} disabled={busy || !plan || files === 0} aria-busy={busy}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("vaultMove.confirm", { count: files })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
