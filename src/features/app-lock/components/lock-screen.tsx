"use client";

import { Fingerprint, Loader2 } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { signOut } from "@/features/session";
import { useT } from "@/i18n/client";
import { androidShell, watchShown } from "@/infrastructure/native";
import { PIN_MIN } from "../lock";
import { unlockWithFinger, unlockWithPin, useAppLock } from "../lock-store";
import { PinInput } from "./pin-input";

/**
 * Covers everything until the PIN or a finger opens it. A modal <dialog>: the
 * browser keeps it above every other window of the page and makes those inert.
 */
export function LockScreen() {
  const t = useT();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [forgot, setForgot] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const show = () => {
      if (element.isConnected && !element.open) element.showModal();
    };
    show();
    // Escape and the back gesture must not open it.
    const stay = (event: Event) => event.preventDefault();
    element.addEventListener("cancel", stay);
    element.addEventListener("close", show);
    // Keys the screens behind listen to (Delete, Ctrl K) don't reach them.
    const keys = (event: KeyboardEvent) => {
      if (event.target instanceof Node && element.contains(event.target)) return;
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      element.removeEventListener("cancel", stay);
      element.removeEventListener("close", show);
      window.removeEventListener("keydown", keys, true);
      element.close();
    };
  }, []);

  // Beside the page: an open window of the page hides everything else in it from screen readers.
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => event.stopPropagation()}
      className="glow m-0 h-dvh max-h-none w-full max-w-none bg-background text-foreground backdrop:bg-background"
    >
      <div className="grid min-h-full place-items-center px-4 py-10">
        <div className="grid w-full max-w-sm justify-items-center gap-6 rounded-3xl bg-card px-6 py-10 text-center shadow-(--shadow-card) md:px-10">
          <LogoMark className="size-14" />
          <h1 id={`${id}-title`} className="text-2xl font-bold tracking-[-0.035em] text-balance">
            {t(forgot ? "appLock.forgotTitle" : "appLock.locked")}
          </h1>
          {forgot ? <Forgot onBack={() => setForgot(false)} /> : <Unlock onForgot={() => setForgot(true)} />}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

function Unlock({ onForgot }: { onForgot: () => void }) {
  const t = useT();
  const id = useId();
  const lock = useAppLock();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((lock.until - now) / 1000));
  const waiting = left > 0;

  useEffect(() => {
    if (lock.until <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [lock.until]);

  const finger = () => unlockWithFinger({ title: t("appLock.locked"), cancel: t("appLock.usePin") });
  // The phone's own window may come by itself; browsers want a press first.
  const offer = useEffectEvent(() => {
    if (lock.finger && androidShell() && document.visibilityState === "visible") void finger();
  });
  useEffect(() => {
    offer();
    return watchShown((shown) => {
      if (shown) offer();
    });
  }, []);

  const attempt = async (value: string) => {
    setBusy(true);
    setWrong(false);
    const answer = await unlockWithPin(value);
    if (answer === "ok") return;
    setNow(Date.now());
    setWrong(true);
    setPin("");
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && !waiting && pin.length >= PIN_MIN) void attempt(pin);
  };

  const message = waiting ? t("appLock.wait", { seconds: left }) : wrong ? t("appLock.wrong") : null;
  return (
    <form onSubmit={submit} className="grid w-full gap-3">
      <Label htmlFor={id} className="justify-center">
        {t("appLock.pin")}
      </Label>
      <PinInput
        id={id}
        value={pin}
        disabled={waiting}
        invalid={wrong}
        describedBy={message ? `${id}-message` : undefined}
        onChange={(value) => {
          setPin(value);
          if (!busy && value.length === lock.length) void attempt(value);
        }}
      />
      {message ? (
        <p id={`${id}-message`} role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={busy || waiting || pin.length < PIN_MIN}>
        {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        {t("appLock.unlock")}
      </Button>
      {lock.finger ? (
        <Button variant="outline" size="lg" onClick={() => void finger()}>
          <Fingerprint aria-hidden="true" />
          {t("appLock.finger")}
        </Button>
      ) : null}
      <Button variant="ghost" onClick={onForgot}>
        {t("appLock.forgot")}
      </Button>
    </form>
  );
}

/** The way back in without the PIN: prove it with Telegram's own sign-in. */
function Forgot({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const leave = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await signOut({ eraseLocal: false });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <div className="grid w-full gap-3">
      <p className="text-pretty text-muted-foreground">{t("appLock.forgotBody")}</p>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t("appLock.forgotFailed")}
        </p>
      ) : null}
      <Button size="lg" disabled={busy} onClick={() => void leave()}>
        {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        {t("app.signOut")}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={onBack}>
        {t("common.cancel")}
      </Button>
    </div>
  );
}
