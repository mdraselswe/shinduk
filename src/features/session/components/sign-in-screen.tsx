"use client";

import {
  ArrowLeft,
  CloudUpload,
  Eye,
  EyeOff,
  HardDrive,
  Loader2,
  QrCode,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { encode } from "uqr";
import { Logo } from "@/components/brand/logo";
import { ChestScene } from "@/components/illustrations/chest-scene";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { site } from "@/config";
import { ROUTES } from "@/config/routes";
import { useLocale, useT } from "@/i18n/client";
import { telegram, TgAuthError, type SentCode } from "@/infrastructure/telegram";
import { localeHref } from "@/lib/locale-href";
import { afterSignIn } from "../session-store";

type Step = { kind: "phone" } | { kind: "code"; sent: SentCode } | { kind: "password"; hint: string | null };

function useAuthError() {
  const t = useT();
  return (error: unknown): string => {
    if (error instanceof TgAuthError) {
      switch (error.code) {
        case "PHONE_INVALID":
        case "CODE_INVALID":
        case "CODE_EXPIRED":
        case "PASSWORD_INVALID":
        case "BANNED":
        case "NETWORK":
          return t(`signin.err.${error.code}`);
        case "FLOOD":
          return t("signin.err.FLOOD", { seconds: error.waitSeconds ?? 60 });
        default:
          // The screen only says "something went wrong"; keep the cause for debugging.
          console.error("Sign-in failed:", error.code, error.message);
          return t("signin.err.UNKNOWN");
      }
    }
    console.error("Sign-in failed:", error);
    return t("signin.err.UNKNOWN");
  };
}

/**
 * Phone: a short welcome with the form under it. Desktop: the form on the
 * left, what Shinduk does and never does on the right.
 */
export function SignInScreen() {
  const t = useT();
  const [way, setWay] = useState<"phone" | "qr">("phone");
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <main
        id="content"
        className="flex flex-col px-5 pt-[calc(var(--safe-t)+2rem)] pb-[calc(var(--safe-b)+1.5rem)] md:px-10"
      >
        <Link
          href={localeHref(useLocale(), ROUTES.home)}
          className="self-start rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Logo name={site.name} />
        </Link>
        <div className="mx-auto grid w-full max-w-sm flex-1 content-start gap-7 pt-12 md:content-center md:pt-0">
          <div className="grid gap-2">
            <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.022em] text-balance">
              {t("signin.title")}
            </h1>
            <p className="text-pretty text-muted-foreground">{t("signin.sub")}</p>
          </div>
          <Segmented
            label={t("signin.way")}
            value={way}
            onChange={setWay}
            options={[
              { value: "phone", label: t("signin.tabPhone"), icon: Smartphone },
              { value: "qr", label: t("signin.tabQr"), icon: QrCode },
            ]}
          />
          {way === "phone" ? <PhoneFlow /> : <QrFlow />}
          {telegram().testMode ? <TestAccountButton /> : null}
          <p className="text-[0.8125rem] text-pretty text-muted-foreground lg:hidden">
            {t("signin.privacy")}
          </p>
        </div>
        <p className="pt-8 text-xs text-muted-foreground max-md:text-center">{t("brand.unofficial")}</p>
      </main>
      <aside className="hidden border-l bg-sidebar px-12 lg:grid lg:content-center lg:justify-items-center">
        <div className="grid w-full max-w-sm gap-10">
          <ChestScene className="w-64" />
          <ul className="grid gap-6">
            {POINTS.map(([Icon, key]) => (
              <li key={key} className="flex gap-4">
                <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                <p className="text-pretty">{t(key)}</p>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

const POINTS = [
  [CloudUpload, "signin.point1"],
  [HardDrive, "signin.point2"],
  [ShieldCheck, "signin.point3"],
] as const;

function PhoneFlow() {
  const t = useT();
  const toMessage = useAuthError();
  const [step, setStep] = useState<Step>({ kind: "phone" });
  const [phone, setPhone] = useState("+880");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof TgAuthError && e.code === "PASSWORD_NEEDED") {
        setStep({
          kind: "password",
          hint: await telegram()
            .passwordHint()
            .catch(() => null),
        });
      } else setError(toMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const sent = await telegram().sendCode(phone.replace(/[\s-]/g, ""));
      setStep({ kind: "code", sent });
      setCode("");
      setWait(sent.timeout ?? 30);
    });
  };

  const verify = (event: FormEvent) => {
    event.preventDefault();
    if (step.kind !== "code") return;
    void run(async () => afterSignIn(await telegram().signIn(step.sent, code.trim())));
  };

  const resend = () => {
    if (step.kind !== "code") return;
    void run(async () => {
      // A code sent to the Telegram app often has no other way to send it again, and an
      // expired one can't be resent: then ask for a brand-new code instead.
      const sent = await telegram()
        .resendCode(step.sent)
        .catch((error: unknown) => {
          if (error instanceof TgAuthError && (error.code === "FLOOD" || error.code === "NETWORK"))
            throw error;
          return telegram().sendCode(step.sent.phone);
        });
      setStep({ kind: "code", sent });
      setCode("");
      setWait(sent.timeout ?? 30);
      toast.success(t("signin.codeResent"));
    });
  };

  const checkPassword = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => afterSignIn(await telegram().checkPassword(password)));
  };

  const errorLine = error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;

  if (step.kind === "phone") {
    return (
      <form onSubmit={sendCode} className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="phone">{t("signin.phone")}</Label>
          <Input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-describedby="phone-hint"
            aria-invalid={error ? true : undefined}
            required
          />
          <p id="phone-hint" className="text-xs text-muted-foreground">
            {t("signin.phoneHint")}
          </p>
        </div>
        {errorLine}
        <Button type="submit" size="lg" disabled={busy || phone.replace(/\D/g, "").length < 7}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {t("signin.sendCode")}
        </Button>
      </form>
    );
  }

  if (step.kind === "code") {
    const where =
      step.sent.kind === "app"
        ? t("signin.codeSentApp")
        : step.sent.kind === "sms"
          ? t("signin.codeSentSms", { phone: step.sent.phone })
          : t("signin.codeSentOther", { phone: step.sent.phone });
    return (
      <form onSubmit={verify} className="grid gap-4">
        <p className="text-sm text-muted-foreground">{where}</p>
        <div className="grid gap-2">
          <Label htmlFor="code">{t("signin.code")}</Label>
          <Input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            className="text-center font-mono text-xl tracking-[0.4em]"
            maxLength={step.sent.length ?? 8}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            aria-invalid={error ? true : undefined}
            autoFocus
            required
          />
        </div>
        {errorLine}
        <Button type="submit" size="lg" disabled={busy || code.length < 4}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {t("signin.verify")}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <Button type="button" variant="ghost" size="sm" onClick={() => setStep({ kind: "phone" })}>
            <ArrowLeft aria-hidden="true" />
            {t("signin.changePhone")}
          </Button>
          <Button type="button" variant="link" size="sm" onClick={resend} disabled={busy || wait > 0}>
            {wait > 0 ? t("signin.resendIn", { seconds: wait }) : t("signin.resend")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={checkPassword} className="grid gap-4">
      <div className="grid gap-1">
        <h2 className="font-medium">{t("signin.password")}</h2>
        <p className="text-sm text-muted-foreground">{t("signin.passwordSub")}</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tg-password" className="sr-only">
          {t("signin.password")}
        </Label>
        <div className="relative">
          <Input
            id="tg-password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            autoFocus
            required
            className="pr-11"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute inset-y-0 right-1 my-auto"
            onClick={() => setShowPassword((s) => !s)}
            aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
          >
            {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </Button>
        </div>
        {step.hint ? (
          <p className="text-xs text-muted-foreground">{t("signin.passwordHint", { hint: step.hint })}</p>
        ) : null}
      </div>
      {errorLine}
      <Button type="submit" size="lg" disabled={busy || !password}>
        {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        {t("signin.verify")}
      </Button>
    </form>
  );
}

function QrImage({ url }: { url: string }) {
  const t = useT();
  const qr = encode(url, { ecc: "M", border: 2 });
  const cells: string[] = [];
  qr.data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) cells.push(`M${String(x)} ${String(y)}h1v1h-1z`);
    }),
  );
  return (
    <svg
      viewBox={`0 0 ${String(qr.size)} ${String(qr.size)}`}
      role="img"
      aria-label={t("signin.qrAlt")}
      className="size-56 rounded-xl bg-scrim-foreground p-2 text-scrim"
      shapeRendering="crispEdges"
    >
      <path d={cells.join("")} fill="currentColor" />
    </svg>
  );
}

function QrFlow() {
  const t = useT();
  const toMessage = useAuthError();
  const [url, setUrl] = useState<string | null>(null);
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needPassword, setNeedPassword] = useState(false);
  const [password, setPassword] = useState("");
  const resolver = useRef<((value: string) => void) | null>(null);

  const start = useEffectEvent((signal: AbortSignal) => {
    void telegram()
      .signInQr({
        onUrl: (next) => {
          setUrl(next);
          setScanned(false);
        },
        onScanned: () => setScanned(true),
        password: () =>
          new Promise<string>((resolve) => {
            resolver.current = resolve;
            setNeedPassword(true);
          }),
        signal,
      })
      .then((user) => afterSignIn(user))
      .catch((e: unknown) => {
        if (!signal.aborted) setError(toMessage(e));
      });
  });

  useEffect(() => {
    const controller = new AbortController();
    start(controller.signal);
    return () => controller.abort();
  }, []);

  if (needPassword) {
    return (
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          resolver.current?.(password);
          setNeedPassword(false);
        }}
      >
        <p className="text-sm text-muted-foreground">{t("signin.passwordSub")}</p>
        <Label htmlFor="qr-password">{t("signin.password")}</Label>
        <Input
          id="qr-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          required
        />
        <Button type="submit" size="lg">
          {t("signin.verify")}
        </Button>
      </form>
    );
  }

  return (
    <div className="grid justify-items-center gap-4">
      {url ? (
        <div className="relative">
          <QrImage url={url} />
          {scanned ? (
            <div className="absolute inset-0 grid place-items-center rounded-xl bg-card/90 text-sm font-medium">
              <span className="flex items-center gap-2">
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                {t("signin.qrScanned")}
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <div role="status" className="skeleton grid size-56 place-items-center rounded-xl">
          <span className="sr-only">{t("signin.qrLoading")}</span>
        </div>
      )}
      <div className="grid gap-1 text-center">
        <h2 className="font-medium">{t("signin.qrTitle")}</h2>
        <ol className="list-inside list-decimal text-sm leading-6 text-muted-foreground">
          <li>{t("signin.qr1")}</li>
          <li>{t("signin.qr2")}</li>
          <li>{t("signin.qr3")}</li>
        </ol>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TestAccountButton() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void telegram()
          .signInTest()
          .then((user) => afterSignIn(user))
          .finally(() => setBusy(false));
      }}
    >
      {t("signin.testAccount")}
    </Button>
  );
}
