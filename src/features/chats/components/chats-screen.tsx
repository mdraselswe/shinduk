"use client";

import { Check, Copy, FileText, Image as ImageIcon, Loader2, Music, Search } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/app/empty-state";
import { Screen } from "@/components/app/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, getMeta, META } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { telegram, type MediaFilter, type TgDialog, type TgDocument } from "@/infrastructure/telegram";
import { cn } from "@/lib/utils";
import { copiedBefore, copyFromChat } from "../copy";
import { chatFileName, copyMark } from "../names";

const FILTERS = ["photoVideo", "document", "audio"] as const satisfies readonly MediaFilter[];
type Filter = (typeof FILTERS)[number];
const ICONS = { photoVideo: ImageIcon, document: FileText, audio: Music } as const;
const PAGE = 60;

/** The person's Telegram chats, then the files in one, to copy into the library by hand. */
export function ChatsScreen() {
  const t = useT();
  const [chat, setChat] = useState<TgDialog | null>(null);
  return chat ? (
    <ChatFiles chat={chat} onBack={() => setChat(null)} />
  ) : (
    <Screen title={t("chats.title")} sub={t("chats.sub")} width="narrow">
      <ChatList onOpen={setChat} />
    </Screen>
  );
}

function ChatList({ onOpen }: { onOpen: (chat: TgDialog) => void }) {
  const t = useT();
  const [chats, setChats] = useState<TgDialog[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const library = await getMeta<number>(META.libraryChatId);
        const found = await telegram().listDialogs(300);
        if (live) setChats(found.filter((d) => d.id !== library));
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (failed) return <EmptyState title={t("chats.offline")} body={t("chats.offlineBody")} />;
  if (!chats) return <ChatListSkeleton />;
  const shown = chats.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="grid gap-4 pb-6">
      <label className="relative block">
        <span className="sr-only">{t("chats.find")}</span>
        <Search
          aria-hidden="true"
          className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("chats.find")}
          className="ps-10"
        />
      </label>
      {shown.length ? (
        <ul className="divide-y overflow-hidden rounded-3xl bg-card shadow-(--shadow-card)">
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c)}
                className="flex min-h-16 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-muted/60 focus-visible:bg-muted active:bg-muted md:px-5"
              >
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-tint text-sm font-bold text-primary"
                >
                  {c.title.slice(0, 1).toUpperCase() || "?"}
                </span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-[0.9375rem] font-medium md:text-sm">
                    {c.kind === "saved" ? t("chats.saved") : c.title}
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground md:text-xs">
                    {t(`chats.kind.${c.kind}`)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t("chats.none")} />
      )}
    </div>
  );
}

function ChatListSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-label={t("app.loading")} className="grid gap-4">
      <Skeleton className="h-(--control-h) w-full rounded-(--control-radius)" />
      <div className="rounded-3xl bg-card px-4 py-2 shadow-(--shadow-card)">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex h-16 items-center gap-3.5">
            <Skeleton className="size-10 rounded-full" />
            <div className="grid flex-1 gap-1.5">
              <Skeleton className="h-3.5 w-2/5 rounded" />
              <Skeleton className="h-3 w-1/5 rounded" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChatFiles({ chat, onBack }: { chat: TgDialog; onBack: () => void }) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>("photoVideo");
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const search = (event: FormEvent) => {
    event.preventDefault();
    setAsked(query.trim());
  };
  const title = chat.kind === "saved" ? t("chats.saved") : chat.title;
  return (
    <Screen title={title} sub={t("chats.readOnly")} onBack={onBack}>
      <div className="grid gap-4 pb-28">
        <div className="grid gap-3 md:flex md:items-center md:justify-between">
          <Segmented
            label={t("chats.filter")}
            value={filter}
            onChange={setFilter}
            className="md:w-96"
            options={FILTERS.map((f) => ({ value: f, label: t(`chats.filter.${f}`), icon: ICONS[f] }))}
          />
          <form onSubmit={search} role="search" className="relative md:w-72">
            <label htmlFor="chat-search" className="sr-only">
              {t("chats.search")}
            </label>
            <Search
              aria-hidden="true"
              className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id="chat-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("chats.search")}
              className="ps-10"
            />
          </form>
        </div>
        {/* Another filter or search starts from the top, with nothing chosen. */}
        <ChatResults key={`${filter}\n${asked}`} chat={chat} filter={filter} query={asked} />
      </div>
    </Screen>
  );
}

function ChatResults({ chat, filter, query }: { chat: TgDialog; filter: Filter; query: string }) {
  const t = useT();
  const [items, setItems] = useState<TgDocument[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<ReadonlyMap<number, TgDocument>>(new Map());
  const [have, setHave] = useState<ReadonlySet<string>>(new Set());
  const [copying, setCopying] = useState(false);

  /** A page of the chat's files, and which of them are in Shinduk already; null when Telegram can't be reached. */
  const fetchPage = async (from: number) => {
    try {
      const page = await telegram().searchDocuments({
        chatId: chat.id,
        filter,
        query,
        offsetId: from,
        limit: PAGE,
      });
      return { ...page, known: await copiedBefore(page.items) };
    } catch {
      return null;
    }
  };
  const show = (page: Awaited<ReturnType<typeof fetchPage>>) => {
    setLoading(false);
    if (!page) return setFailed(true);
    setItems((before) => [...before, ...page.items]);
    setHave((before) => new Set([...before, ...page.known]));
    setNext(page.nextOffsetId);
  };
  const more = (from: number) => {
    setLoading(true);
    setFailed(false);
    void fetchPage(from).then(show);
  };
  const first = useEffectEvent((page: Awaited<ReturnType<typeof fetchPage>>) => show(page));
  const firstPage = useEffectEvent(() => fetchPage(0));
  useEffect(() => {
    let live = true;
    void firstPage().then((page) => live && first(page));
    return () => {
      live = false;
    };
  }, []);

  const toggle = (doc: TgDocument) =>
    setPicked((before) => {
      const after = new Map(before);
      if (after.has(doc.messageId)) after.delete(doc.messageId);
      else after.set(doc.messageId, doc);
      return after;
    });

  const copy = async () => {
    setCopying(true);
    try {
      const docs = [...picked.values()];
      const { copied, already } = await copyFromChat(chat, docs, t("chats.source"));
      setHave((before) => new Set([...before, ...docs.map(copyMark)]));
      setPicked(new Map());
      if (copied) toast.success(t("chats.copied", { count: copied }));
      else if (already) toast(t("chats.already", { count: already }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(
        message === "forwards-restricted" ? t("chats.restricted") : t("common.error", { error: message }),
      );
    } finally {
      setCopying(false);
    }
  };

  return (
    <>
      {failed && !items.length ? (
        <EmptyState title={t("chats.offline")} body={t("chats.offlineBody")} />
      ) : !loading && !items.length ? (
        <EmptyState title={t("chats.empty")} body={t("chats.emptyBody")} />
      ) : (
        <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5 md:gap-2.5 xl:grid-cols-7">
          {items.map((doc) => (
            <li key={doc.messageId}>
              <Tile
                doc={doc}
                picked={picked.has(doc.messageId)}
                copied={have.has(copyMark(doc))}
                onToggle={() => toggle(doc)}
              />
            </li>
          ))}
          {loading
            ? Array.from({ length: items.length ? 5 : 15 }, (_, i) => (
                <li key={`s${String(i)}`} aria-hidden="true">
                  <Skeleton className="aspect-square w-full rounded-2xl" />
                </li>
              ))
            : null}
        </ul>
      )}
      {loading ? (
        <p role="status" className="sr-only">
          {t("app.loading")}
        </p>
      ) : null}
      {next !== null && !loading && items.length ? (
        <Button variant="outline" className="justify-self-center" onClick={() => more(next)}>
          {t("chats.more")}
        </Button>
      ) : null}

      {picked.size ? (
        <div className="fixed inset-x-4 bottom-[calc(var(--tabs-h)+var(--safe-b)+0.75rem)] z-40 mx-auto flex max-w-md items-center gap-3 rounded-3xl bg-bar p-2 ps-5 text-scrim-foreground shadow-(--shadow-overlay) md:bottom-6 md:left-[calc(var(--side-w)+1rem)]">
          <p aria-live="polite" className="min-w-0 flex-1 truncate font-semibold nums">
            {t("chats.picked", {
              count: picked.size,
              size: formatBytes([...picked.values()].reduce((n, d) => n + d.size, 0)),
            })}
          </p>
          <Button onClick={() => void copy()} disabled={copying} aria-busy={copying}>
            {copying ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Copy aria-hidden="true" />}
            {t("chats.copy")}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** A thumbnail, fetched once it comes near the screen. */
function Tile({
  doc,
  picked,
  copied,
  onToggle,
}: {
  doc: TgDocument;
  picked: boolean;
  copied: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const box = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element || !doc.hasThumb) return;
    let url: string | null = null;
    let live = true;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        void telegram()
          .thumbnail(doc.chatId, doc.messageId, "m")
          .then((blob) => {
            if (!blob || !live) return;
            url = URL.createObjectURL(blob);
            setSrc(url);
          })
          .catch(() => undefined);
      },
      { rootMargin: "300px" },
    );
    io.observe(element);
    return () => {
      live = false;
      io.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc.chatId, doc.messageId, doc.hasThumb]);

  const name = chatFileName(doc);
  const Icon = doc.mime.startsWith("audio/")
    ? Music
    : doc.mime.startsWith("image/") || doc.mime.startsWith("video/")
      ? ImageIcon
      : FileText;
  return (
    <button
      ref={box}
      type="button"
      aria-pressed={picked}
      onClick={onToggle}
      title={name}
      className={cn(
        "relative grid aspect-square w-full place-items-center overflow-hidden rounded-2xl bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring",
        picked && "ring-3 ring-primary",
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a blob: URL from Telegram, not an optimisable image
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <Icon aria-hidden="true" className="size-7 text-muted-foreground" />
      )}
      <span className="absolute inset-x-0 bottom-0 grid bg-linear-to-t from-scrim/75 to-transparent px-2 pt-5 pb-1.5 text-left text-[0.6875rem] leading-tight text-scrim-foreground">
        <span className="truncate font-medium">{name}</span>
        <span className="nums opacity-85">
          {fmt.date(doc.date)} · {formatBytes(doc.size)}
        </span>
      </span>
      {copied ? (
        <span className="absolute top-1.5 left-1.5 rounded-full bg-scrim/70 px-2 py-0.5 text-[0.6875rem] font-semibold text-scrim-foreground">
          {t("chats.inShinduk")}
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full border-2 border-scrim-foreground/90",
          picked ? "bg-primary text-primary-foreground" : "bg-scrim/30",
        )}
      >
        {picked ? <Check className="size-3.5" /> : null}
      </span>
      <span className="sr-only">{t(picked ? "chats.pickedOne" : "chats.pickOne")}</span>
    </button>
  );
}
