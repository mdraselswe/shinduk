"use client";

import { KeyRound, Lock, LockOpen, LockKeyhole } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ListGroup, ListRow } from "@/components/app/list-group";
import { SwitchRow } from "@/components/app/switch-row";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { useT } from "@/i18n/client";
import { enrolFinger, fingerSupported } from "@/infrastructure/native";
import { phonePlatform } from "@/lib/phone-platform";
import { LOCK_AFTER, PIN_MIN } from "../lock";
import { changeLock, checkPin, lockNow, setPin, turnLockOff, useAppLock } from "../lock-store";
import { PinInput } from "./pin-input";

type Step = "set" | "change" | "off";

/** Settings → App lock. */
export function AppLockSettings() {
  const t = useT();
  const lock = useAppLock();
  const [step, setStep] = useState<Step>("set");
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  const [canFinger, setCanFinger] = useState(false);
  const [asking, setAsking] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    let current = true;
    void fingerSupported().then((yes) => current && setCanFinger(yes));
    return () => {
      current = false;
    };
  }, []);

  const ask = (next: Step) => {
    setStep(next);
    // Each time an empty form.
    setRound((n) => n + 1);
    setOpen(true);
  };
  const setFinger = async (on: boolean) => {
    if (!on) return changeLock({ finger: null });
    setHelp(false);
    setAsking(true);
    const finger = await enrolFinger({ title: t("appLock.on"), cancel: t("common.cancel") }).catch(
      () => null,
    );
    setAsking(false);
    if (!finger) {
      // An iPhone may offer an app that then refuses the passkey; the page only hears "no".
      if (phonePlatform() === "ios") setHelp(true);
      else toast.error(t("appLock.fingerFailed"));
      return;
    }
    await changeLock({ finger });
  };

  const on = lock.status !== "off";
  return (
    <>
      <ListGroup title={t("appLock.title")} note={t("appLock.note")}>
        {on ? (
          <>
            <div className="grid gap-2.5 px-4 py-3.5 md:flex md:items-center md:justify-between md:px-5">
              <p className="text-[0.9375rem] font-medium md:text-sm">{t("appLock.after")}</p>
              <Segmented
                label={t("appLock.after")}
                value={lock.after}
                onChange={(after) => void changeLock({ after })}
                className="md:w-80"
                options={LOCK_AFTER.map((value) => ({ value, label: t(`appLock.after.${value}`) }))}
              />
            </div>
            {canFinger || lock.finger ? (
              <SwitchRow
                checked={lock.finger}
                disabled={asking}
                onChange={(next) => void setFinger(next)}
                label={t("appLock.fingerToggle")}
                hint={t("appLock.fingerHint")}
              />
            ) : null}
            <ListRow icon={Lock} tone={1} title={t("appLock.now")} onClick={lockNow} />
            <ListRow icon={KeyRound} tone={2} title={t("appLock.change")} onClick={() => ask("change")} />
            <ListRow icon={LockOpen} tone={5} title={t("appLock.off")} onClick={() => ask("off")} />
          </>
        ) : (
          <ListRow
            icon={LockKeyhole}
            tone={1}
            title={t("appLock.on")}
            sub={t("appLock.onSub")}
            onClick={() => ask("set")}
          />
        )}
      </ListGroup>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <PinForm key={round} step={step} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("appLock.passkeyTitle")}</DialogTitle>
            <DialogDescription>{t("appLock.passkeyBody")}</DialogDescription>
          </DialogHeader>
          <ol className="grid list-decimal gap-2 ps-5 text-sm text-pretty">
            <li>{t("appLock.passkeyStep1")}</li>
            <li>{t("appLock.passkeyStep2")}</li>
            <li>{t("appLock.passkeyStep3")}</li>
          </ol>
          <p className="text-xs text-pretty text-muted-foreground">{t("appLock.passkeyNote")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHelp(false)}>
              {t("common.close")}
            </Button>
            <Button onClick={() => void setFinger(true)}>{t("app.retry")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const TITLES = { set: "appLock.setTitle", change: "appLock.changeTitle", off: "appLock.offTitle" } as const;

function PinForm({ step, onClose }: { step: Step; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [current, setCurrent] = useState("");
  const [pin, setNew] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const asksCurrent = step !== "set";
  const asksNew = step !== "off";
  const complete =
    (!asksCurrent || current.length >= PIN_MIN) &&
    (!asksNew || (pin.length >= PIN_MIN && repeat.length >= PIN_MIN));

  const save = async () => {
    if (asksNew && pin !== repeat) return setError(t("appLock.different"));
    if (asksCurrent) {
      const answer = await checkPin(current);
      if (answer === "wrong") return setError(t("appLock.wrong"));
      if (answer === "wait") return setError(t("appLock.tooMany"));
    }
    if (asksNew) await setPin(pin);
    else await turnLockOff();
    toast.success(t(asksNew ? "appLock.saved" : "appLock.removed"));
    onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    void save()
      .catch((e: unknown) =>
        setError(t("common.error", { error: e instanceof Error ? e.message : String(e) })),
      )
      .finally(() => setBusy(false));
  };

  const field = (name: string, label: string, value: string, onChange: (pin: string) => void) => (
    <div className="grid gap-2">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <PinInput
        id={`${id}-${name}`}
        value={value}
        onChange={onChange}
        describedBy={error ? `${id}-error` : undefined}
      />
    </div>
  );
  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t(TITLES[step])}</DialogTitle>
        <DialogDescription>{t(asksNew ? "appLock.setBody" : "appLock.offBody")}</DialogDescription>
      </DialogHeader>
      {asksCurrent ? field("current", t("appLock.current"), current, setCurrent) : null}
      {asksNew ? field("new", t("appLock.new"), pin, setNew) : null}
      {asksNew ? field("repeat", t("appLock.repeat"), repeat, setRepeat) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={busy || !complete} aria-busy={busy}>
          {t(asksNew ? "appLock.save" : "appLock.off")}
        </Button>
      </DialogFooter>
    </form>
  );
}
