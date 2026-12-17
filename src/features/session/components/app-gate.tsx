"use client";

import { AlertTriangle, Loader2, Ticket } from "lucide-react";
import { useState, type FormEvent } from "react";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n/client";
import { redeemInvite, retrySession, type InviteError, type SessionState } from "../session-store";
import { SignInScreen } from "./sign-in-screen";

/** Everything shown before the library is ready: sign-in, invite, opening, errors. */
export function AppGate({ state }: { state: Exclude<SessionState, { status: "ready" }> }) {
  switch (state.status) {
    case "signed-out":
      return <SignInScreen />;
    case "invite":
      return <InviteScreen name={state.user.firstName} />;
    case "error":
      return <ErrorScreen />;
    case "unsupported":
      return <Notice kind="unsupported" />;
    case "not-configured":
      return <Notice kind="not-configured" />;
    default:
      return <OpeningScreen step={state.status === "opening" ? state.step : null} />;
  }
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="grid w-full max-w-md justify-items-center gap-5 text-center">{children}</div>
    </div>
  );
}

function OpeningScreen({ step }: { step: "finding" | "creating" | "restoring" | null }) {
  const t = useT();
  const label = step ? t(`app.step.${step}`) : t("app.loading");
  return (
    <Centered>
      <div className="relative">
        <LogoMark className="size-16 float" lifted={step === "restoring" || step === "creating"} />
      </div>
      <p role="status" aria-live="polite" className="flex items-center gap-2 text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
        {label}
      </p>
    </Centered>
  );
}

function ErrorScreen() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Centered>
      <AlertTriangle aria-hidden="true" className="size-10 text-warning" />
      <div className="grid gap-2">
        <h1 className="font-heading text-2xl font-semibold">{t("app.errorTitle")}</h1>
        <p className="text-muted-foreground">{t("app.errorBody")}</p>
      </div>
      <Button
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void retrySession().finally(() => setBusy(false));
        }}
      >
        {t("app.retry")}
      </Button>
    </Centered>
  );
}

function Notice({ kind }: { kind: "unsupported" | "not-configured" }) {
  const t = useT();
  return (
    <Centered>
      <AlertTriangle aria-hidden="true" className="size-10 text-warning" />
      <p className="text-pretty text-muted-foreground">
        {kind === "unsupported" ? t("app.unsupported") : t("app.notConfigured")}
      </p>
    </Centered>
  );
}

function InviteScreen({ name }: { name: string }) {
  const t = useT();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<InviteError | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    void redeemInvite(code)
      .then(setError)
      .finally(() => setBusy(false));
  };
  return (
    <Centered>
      <span className="inline-flex size-14 items-center justify-center rounded-2xl bg-highlight/15 text-foreground">
        <Ticket aria-hidden="true" className="size-7" />
      </span>
      <div className="grid gap-2">
        <h1 className="font-heading text-2xl font-semibold">{t("invite.title")}</h1>
        <p className="text-pretty text-muted-foreground">{t("invite.sub")}</p>
        <p className="text-sm text-muted-foreground">{t("invite.signedInAs", { name })}</p>
      </div>
      <form onSubmit={submit} className="grid w-full gap-3 text-left">
        <Label htmlFor="invite">{t("invite.code")}</Label>
        <Input
          id="invite"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="SHK-XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          className="text-center font-mono tracking-widest"
          aria-invalid={error ? true : undefined}
          required
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {t(`invite.err.${error}`)}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={busy || code.trim().length < 6}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {t("invite.submit")}
        </Button>
      </form>
    </Centered>
  );
}
