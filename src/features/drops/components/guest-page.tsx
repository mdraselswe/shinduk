"use client";

import { AlertTriangle, Inbox, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { useEffect, useEffectEvent, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBytes } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { dropApi, DropError, type DropApi, type GuestMe, type RemoteFile } from "../drop-api";
import { dropKey, newId, openMeta, parseGuestFragment, type Welcome } from "../drop-link";
import { fetchFile, fetchThumb, sendFiles, type Outgoing, type SendProgress } from "../drop-transfer";
import { DropBrowser, type BrowserFile } from "./drop-browser";

type State =
  | { kind: "loading" }
  | { kind: "problem"; problem: "invalid" | "closed" | "failed" }
  | { kind: "password"; wrong: boolean }
  | { kind: "open"; me: GuestMe; welcome: Welcome };

interface Listing {
  files: BrowserFile[];
  remote: ReadonlyMap<string, RemoteFile>;
  folders: string[];
}

type Opened =
  | Exclude<State, { kind: "open" } | { kind: "loading" }>
  | {
      kind: "open";
      me: GuestMe;
      welcome: Welcome;
      key: CryptoKey;
      pass: string | undefined;
      listing: Listing;
    };

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** The page a guest's link opens (docs/adr/0014): no account, everything encrypted in this browser. */
export function GuestPage() {
  const t = useT();
  const fmt = useFormatter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [pass, setPass] = useState<string | undefined>(undefined);
  const [files, setFiles] = useState<BrowserFile[]>([]);
  const [remote, setRemote] = useState<ReadonlyMap<string, RemoteFile>>(new Map());
  const [folders, setFolders] = useState<string[]>([]);
  const [sending, setSending] = useState<SendProgress | null>(null);
  const [link] = useState(() =>
    typeof window === "undefined" ? null : parseGuestFragment(window.location.hash),
  );
  const [key, setKey] = useState<CryptoKey | null>(null);

  const api = (given = pass): DropApi | null =>
    link
      ? dropApi(link.dropId, { guest: `${link.guestId}.${link.token}`, ...(given ? { pass: given } : {}) })
      : null;

  /** Reads and decrypts the guest's own files and folders. */
  const readListing = async (a: DropApi, k: CryptoKey): Promise<Listing> => {
    const listing = await a.files();
    const out: BrowserFile[] = [];
    for (const f of listing.files) {
      const meta = await openMeta(f.meta, k).catch(() => null);
      if (!meta) continue;
      out.push({
        id: f.id,
        name: meta.n,
        folder: meta.p,
        type: meta.t,
        size: meta.s,
        modified: meta.m,
        createdAt: f.createdAt,
        from: null,
        trashed: Boolean(f.trashedAt),
        thumb: f.hasThumb ? () => fetchThumb(a, f.id, k) : null,
      });
    }
    const paths: string[] = [];
    for (const folder of listing.folders) {
      const path = await decryptJson<string>(folder.path, k).catch(() => null);
      if (path) paths.push(path);
    }
    return {
      files: out.sort((x, y) => y.createdAt - x.createdAt),
      remote: new Map(listing.files.map((f) => [f.id, f])),
      folders: paths,
    };
  };
  const showListing = (listing: Listing) => {
    setRemote(listing.remote);
    setFiles(listing.files);
    setFolders(listing.folders);
  };
  const refresh = (a: DropApi, k: CryptoKey) => readListing(a, k).then(showListing);

  /** Opens the folder with the link (and password): what to show, without showing it yet. */
  const load = async (given?: string): Promise<Opened> => {
    const a = api(given);
    if (!link || !a) return { kind: "problem", problem: "invalid" };
    try {
      const me = await a.me();
      if (me.owner) return { kind: "problem", problem: "invalid" };
      const k = await dropKey(link.key);
      const welcome = await decryptJson<Welcome>(me.welcome, k);
      return { kind: "open", me, welcome, key: k, pass: given, listing: await readListing(a, k) };
    } catch (error) {
      if (error instanceof DropError && error.code === "password")
        return { kind: "password", wrong: given !== undefined };
      if (error instanceof DropError && (error.status === 403 || error.status === 404))
        return { kind: "problem", problem: "closed" };
      return { kind: "problem", problem: "failed" };
    }
  };
  const show = (opened: Opened) => {
    if (opened.kind !== "open") return setState(opened);
    setKey(opened.key);
    setPass(opened.pass);
    showListing(opened.listing);
    setState({ kind: "open", me: opened.me, welcome: opened.welcome });
  };
  const open = (given?: string) => load(given).then(show);

  // Opens once, with the link it was given.
  const firstLoad = useEffectEvent(() => load());
  const firstShow = useEffectEvent(show);
  useEffect(() => {
    let live = true;
    void firstLoad().then((opened) => live && firstShow(opened));
    return () => {
      live = false;
    };
  }, []);

  const a = api();

  const onSend = (chosen: Outgoing[]) => {
    if (!a || !key) return;
    setSending({ done: 0, total: 1, files: chosen.length, sent: 0 });
    void sendFiles(a, key, chosen, setSending)
      .then((n) => toast.success(t("drops.sent", { count: n })))
      .catch((error: unknown) =>
        toast.error(
          error instanceof DropError && error.code === "quota" ? t("drops.quota") : t("drops.sendFailed"),
        ),
      )
      .finally(() => {
        setSending(null);
        // Opens again: the list and the space used both changed.
        void open(pass);
      });
  };

  if (state.kind === "loading")
    return (
      <Shell>
        <Loader2 aria-hidden="true" className="mx-auto size-6 animate-spin text-primary" />
        <p role="status" className="text-center text-sm text-muted-foreground">
          {t("app.loading")}
        </p>
      </Shell>
    );
  if (state.kind === "problem")
    return (
      <Shell>
        <AlertTriangle aria-hidden="true" className="mx-auto size-8 text-warning" />
        <h1 className="text-center text-xl font-bold">{t(`guest.problem.${state.problem}`)}</h1>
      </Shell>
    );
  if (state.kind === "password")
    return (
      <Shell>
        <LockKeyhole aria-hidden="true" className="mx-auto size-8 text-primary" />
        <h1 className="text-center text-xl font-bold">{t("guest.passwordTitle")}</h1>
        <form
          className="grid gap-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void open(password);
          }}
        >
          <Label htmlFor="guest-password">{t("guest.password")}</Label>
          <Input
            id="guest-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            aria-invalid={state.wrong || undefined}
            aria-describedby={state.wrong ? "guest-wrong" : undefined}
          />
          {state.wrong ? (
            <p id="guest-wrong" className="text-sm text-destructive">
              {t("guest.wrongPassword")}
            </p>
          ) : null}
          <Button type="submit" disabled={!password}>
            {t("guest.open")}
          </Button>
        </form>
      </Shell>
    );

  const { me, welcome } = state;
  return (
    <div className="mx-auto grid w-full max-w-5xl content-start gap-6 px-4 py-6 md:px-8 md:py-10">
      <header className="flex items-start gap-3">
        <LogoMark className="size-10 shrink-0" />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-[-0.03em]">{welcome.folder}</h1>
          <p className="text-[0.9375rem] text-muted-foreground md:text-sm">
            {welcome.owner ? t("guest.from", { name: welcome.owner }) : t("guest.fromSomeone")}
          </p>
        </div>
      </header>
      <section className="grid gap-1 rounded-(--card-radius) bg-card p-4 shadow-(--shadow-card)">
        <p className="flex items-center gap-2 text-[0.9375rem] md:text-sm">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
          {t("guest.private")}
        </p>
        <p className="text-[0.8125rem] text-muted-foreground nums md:text-xs">
          {t("guest.limits", {
            used: formatBytes(me.used),
            quota: formatBytes(me.quota),
            date: fmt.date(me.expiresAt),
          })}
        </p>
      </section>
      {a && key ? (
        <DropBrowser
          files={files}
          folders={folders}
          sending={sending}
          onSend={onSend}
          onNewFolder={async (path) => {
            await a.addFolder(newId(), await encryptJson(path, key));
            await refresh(a, key);
          }}
          onDownload={(file) => {
            const found = remote.get(file.id);
            if (!found) return;
            const id = toast.loading(t("files.downloading", { name: file.name }));
            void fetchFile(a, found, key, file.type)
              .then((blob) => {
                save(blob, file.name);
                toast.success(t("files.downloaded", { name: file.name }), { id });
              })
              .catch(() => toast.error(t("files.downloadFailed"), { id }));
          }}
          onDelete={(file) => {
            void a
              .deleteFile(file.id)
              .then(() => refresh(a, key))
              .then(() => toast(t("guest.deleted", { name: file.name })))
              .catch(() => toast.error(t("drops.sendFailed")));
          }}
        />
      ) : null}
      {files.length === 0 && !sending ? (
        <p className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground md:text-xs">
          <Inbox aria-hidden="true" className="size-4" />
          {t("guest.hint")}
        </p>
      ) : null}
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid min-h-[60dvh] w-full max-w-sm content-center gap-4 px-4 py-10">
      {children}
    </div>
  );
}
