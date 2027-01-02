"use client";

import { AlertTriangle, Inbox, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { useEffect, useEffectEvent, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { features } from "@/config";
import { decodeIndex, SelfieSearch, type FaceMatches } from "@/features/face-search";
import { formatBytes, mimeOf } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { decryptBytes, decryptJson, encryptJson } from "@/lib/crypto";
import { dropApi, DropError, type DropApi, type GuestMe, type RemoteFile, type ViewMe } from "../drop-api";
import {
  dropKey,
  newId,
  openMeta,
  parseGuestFragment,
  parseViewFragment,
  type ViewBundle,
  type Welcome,
} from "../drop-link";
import { fetchFile, fetchThumb, openFile } from "../drop-transfer";
import { DropBrowser, type BrowserFile, type BrowserFolder } from "./drop-browser";
import { useSending } from "./use-sending";

/** What opened: an upload link (with its limits) or a public view link. */
type Visit = GuestMe | ViewMe;

type State =
  | { kind: "loading" }
  | { kind: "problem"; problem: "invalid" | "closed" | "failed" }
  /** `wait`: too many wrong ones, minutes until the next try. */
  | { kind: "password"; wrong: boolean; wait?: number }
  | { kind: "open"; me: Visit; welcome: Welcome };

interface Listing {
  files: BrowserFile[];
  remote: ReadonlyMap<string, RemoteFile>;
  folders: (BrowserFolder & { id: string })[];
  /** Files this link has no key for (yet). */
  locked: number;
}

/** The key that opens a sender's files; null when this link has none for them. */
type KeyOf = (guestId: string) => CryptoKey | null;

type Opened =
  | Exclude<State, { kind: "open" } | { kind: "loading" }>
  | {
      kind: "open";
      me: Visit;
      welcome: Welcome;
      keyOf: KeyOf;
      pass: string | undefined;
      listing: Listing;
    };

/**
 * The page a guest's link or a public link opens (docs/adr/0014): no account,
 * everything encrypted and decrypted in this browser.
 */
export function GuestPage() {
  const t = useT();
  const fmt = useFormatter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [pass, setPass] = useState<string | undefined>(undefined);
  const [files, setFiles] = useState<BrowserFile[]>([]);
  const [remote, setRemote] = useState<ReadonlyMap<string, RemoteFile>>(new Map());
  const [folders, setFolders] = useState<Listing["folders"]>([]);
  const [locked, setLocked] = useState(0);
  const [link] = useState(() =>
    typeof window === "undefined" ? null : parseGuestFragment(window.location.hash),
  );
  const [viewLink] = useState(() =>
    typeof window === "undefined" ? null : parseViewFragment(window.location.hash),
  );
  const [keyOf, setKeyOf] = useState<{ get: KeyOf } | null>(null);
  /** The photos a selfie was found in, on a public link. */
  const [matches, setMatches] = useState<FaceMatches | null>(null);
  const [withMaybe, setWithMaybe] = useState(false);

  const api = (given = pass): DropApi | null => {
    const more = given ? { pass: given } : {};
    if (viewLink) return dropApi(viewLink.dropId, { view: `${viewLink.viewId}.${viewLink.token}`, ...more });
    return link ? dropApi(link.dropId, { guest: `${link.guestId}.${link.token}`, ...more }) : null;
  };

  /** Reads and decrypts the files and folders this link shows. */
  const readListing = async (a: DropApi, keyFor: KeyOf): Promise<Listing> => {
    const listing = await a.files();
    const out: BrowserFile[] = [];
    let shut = 0;
    for (const f of listing.files) {
      const k = keyFor(f.guestId);
      const meta = k ? await openMeta(f.meta, k).catch(() => null) : null;
      if (!k || !meta) {
        shut += 1;
        continue;
      }
      out.push({
        id: f.id,
        name: meta.n,
        folder: meta.p,
        type: mimeOf(meta.n, meta.t),
        size: meta.s,
        modified: meta.m,
        createdAt: f.createdAt,
        who: f.guestId,
        from: null,
        trashed: Boolean(f.trashedAt),
        thumb: f.hasThumb ? (ahead) => fetchThumb(a, f.id, k, ahead) : null,
      });
    }
    const paths: Listing["folders"] = [];
    for (const folder of listing.folders) {
      const k = keyFor(folder.guestId);
      const path = k ? await decryptJson<string>(folder.path, k).catch(() => null) : null;
      if (path) paths.push({ id: folder.id, path, who: folder.guestId });
    }
    return {
      files: out.sort((x, y) => y.createdAt - x.createdAt),
      remote: new Map(listing.files.map((f) => [f.id, f])),
      folders: paths,
      locked: shut,
    };
  };
  const showListing = (listing: Listing) => {
    setRemote(listing.remote);
    setFiles(listing.files);
    setFolders(listing.folders);
    setLocked(listing.locked);
  };
  const refresh = (a: DropApi, keyFor: KeyOf) => readListing(a, keyFor).then(showListing);

  /** Opens the folder with the link (and password): what to show, without showing it yet. */
  const load = async (given?: string): Promise<Opened> => {
    const a = api(given);
    if (!a) return { kind: "problem", problem: "invalid" };
    try {
      let me: Visit;
      let welcome: Welcome;
      let keyFor: KeyOf;
      if (viewLink) {
        const view = await a.viewMe();
        const bundle = await decryptJson<ViewBundle>(view.bundle, await dropKey(viewLink.key));
        const keys = new Map<string, CryptoKey>();
        for (const [id, raw] of Object.entries(bundle.keys)) keys.set(id, await dropKey(raw));
        me = view;
        welcome = bundle;
        keyFor = (id) => keys.get(id) ?? null;
      } else {
        const found = await a.me();
        if (!link || found.owner) return { kind: "problem", problem: "invalid" };
        const k = await dropKey(link.key);
        me = found;
        welcome = await decryptJson<Welcome>(found.welcome, k);
        keyFor = () => k;
      }
      return { kind: "open", me, welcome, keyOf: keyFor, pass: given, listing: await readListing(a, keyFor) };
    } catch (error) {
      if (error instanceof DropError && error.code === "password")
        return { kind: "password", wrong: given !== undefined };
      if (error instanceof DropError && error.code === "password_wait")
        return { kind: "password", wrong: false, wait: Math.max(1, Math.ceil((error.retry ?? 60) / 60)) };
      if (error instanceof DropError && (error.status === 403 || error.status === 404))
        return { kind: "problem", problem: "closed" };
      return { kind: "problem", problem: "failed" };
    }
  };
  const show = (opened: Opened) => {
    if (opened.kind !== "open") return setState(opened);
    setKeyOf({ get: opened.keyOf });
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
  // An upload link's own key; a public link never sends anything.
  const key = !viewLink && link && keyOf ? keyOf.get(link.guestId) : null;

  const upload = useSending({
    target: () => Promise.resolve(a && key ? { api: a, key } : null),
    there: files,
    // Opens again: the list and the space used both changed. Not when that fails: the rest is still to send.
    onEnd: () => void load(pass).then((opened) => opened.kind === "open" && show(opened)),
  });

  const loadFile = async (file: BrowserFile, signal?: AbortSignal) => {
    const found = remote.get(file.id);
    const k = keyOf?.get(file.who);
    if (!a || !found || !k) throw new Error("missing");
    return fetchFile(a, found, k, file.type, signal);
  };
  const openStream = (file: BrowserFile) => {
    const found = remote.get(file.id);
    const k = keyOf?.get(file.who);
    if (!a || !found || !k) throw new Error("missing");
    return openFile(a, found, k);
  };
  const loadFaces = async () => {
    if (!a || !viewLink) return null;
    const sealed = await a.viewFaces();
    return sealed ? decodeIndex(await decryptBytes(sealed, await dropKey(viewLink.key))) : null;
  };
  const afterDelete = () => {
    if (a && keyOf) return refresh(a, keyOf.get);
    return Promise.resolve();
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
          {state.wait ? (
            <p role="alert" className="text-sm text-destructive">
              {t("guest.waitPassword", { count: state.wait })}
            </p>
          ) : null}
          <Button type="submit" disabled={!password}>
            {t("guest.open")}
          </Button>
        </form>
      </Shell>
    );

  const { me, welcome } = state;
  // Their photos only, best matches first, in one place rather than in folders.
  const byId = new Map(files.map((f) => [f.id, f]));
  const mine = matches
    ? [...matches.sure, ...(withMaybe ? matches.maybe : [])].flatMap((id) => {
        const file = byId.get(id);
        return file ? [{ ...file, folder: "" }] : [];
      })
    : null;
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
          {t("view" in me ? "guest.viewOnly" : "guest.private")}
        </p>
        <p className="text-[0.8125rem] text-muted-foreground nums md:text-xs">
          {"view" in me
            ? t("guest.viewUntil", { date: fmt.date(me.expiresAt) })
            : t("guest.limits", {
                used: formatBytes(me.used),
                quota: formatBytes(me.quota),
                date: fmt.date(me.expiresAt),
              })}
        </p>
      </section>
      {features.faceSearch && "view" in me && me.faces ? (
        <SelfieSearch
          loadIndex={loadFaces}
          matches={matches}
          withMaybe={withMaybe}
          onMatches={(found) => {
            setMatches(found);
            // Nothing sure: the possible ones are shown at once.
            setWithMaybe(found !== null && found.sure.length === 0);
          }}
          onWithMaybe={setWithMaybe}
        />
      ) : null}
      {a && keyOf && mine?.length !== 0 ? (
        <DropBrowser
          key={mine ? "mine" : "all"}
          files={mine ?? files}
          folders={mine ? [] : folders}
          zipName={welcome.folder}
          sending={upload.sending}
          left={upload.left}
          onStop={upload.stop}
          onResend={upload.resend}
          onGiveUp={upload.giveUp}
          load={loadFile}
          open={openStream}
          {...(key
            ? {
                onSend: upload.send,
                confirmDelete: true,
                onNewFolder: async (path: string) => {
                  await a.addFolder(newId(), await encryptJson(path, key));
                  await afterDelete();
                },
                onDelete: (file: BrowserFile) => {
                  void a
                    .deleteFile(file.id)
                    .then(afterDelete)
                    .then(() => toast(t("guest.deleted", { name: file.name })))
                    .catch(() => toast.error(t("drops.sendFailed")));
                },
                onDeleteFolder: (path: string, inside: BrowserFile[]) => {
                  void (async () => {
                    for (const file of inside) await a.deleteFile(file.id);
                    for (const f of folders)
                      if (f.path === path || f.path.startsWith(`${path}/`)) await a.deleteFolder(f.id);
                  })()
                    .then(() => toast(t("guest.deleted", { name: path })))
                    .catch(() => toast.error(t("drops.sendFailed")))
                    .finally(() => void afterDelete());
                },
              }
            : {})}
        />
      ) : null}
      {locked > 0 ? (
        <p role="status" className="text-[0.8125rem] text-muted-foreground md:text-xs">
          {t("guest.locked", { count: locked })}
        </p>
      ) : null}
      {key && files.length === 0 && !upload.sending ? (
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
