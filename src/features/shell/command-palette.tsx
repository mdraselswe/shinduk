"use client";

import { BookImage, CornerDownLeft, Search, UsersRound, type LucideIcon } from "lucide-react";
import type { Route } from "next";
import { useRouter } from "next/navigation";

import { type ReactNode, type RefObject, useDeferredValue, useId, useRef, useState } from "react";
import { IconTile } from "@/components/app/icon-tile";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { features } from "@/config";
import { ROUTES, type AppRoute } from "@/config/routes";
import { FileThumb } from "@/features/files";
import {
  formatBytes,
  libraryDb,
  matchesWords,
  searchable,
  searchText,
  searchWords,
  useLive,
  type AlbumEntry,
  type FileEntry,
  type PersonEntry,
} from "@/features/library";
import { peopleEnabled } from "@/features/people";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { ALL_NAV } from "./nav";

const MAX_FILES = 12;
/** Albums, and people, shown at most. */
const MAX_NAMES = 5;

interface Hit {
  key: string;
  label: string;
  detail?: string;
  lead: ReactNode;
  go: () => void;
}

/** Newest files whose name or folder contains every word. */
async function findFiles(words: readonly string[]): Promise<FileEntry[]> {
  return libraryDb()
    .files.orderBy("date")
    .reverse()
    .filter((f) => !f.trashedAt && !f.vault && matchesWords(searchable(f), words))
    .limit(MAX_FILES)
    .toArray();
}

interface Found {
  files: FileEntry[];
  albums: AlbumEntry[];
  people: PersonEntry[];
}
const NOTHING: Found = { files: [], albums: [], people: [] };

async function find(query: string): Promise<Found> {
  const words = searchWords(query);
  if (words.length === 0) return NOTHING;
  const db = libraryDb();
  const [files, albums, people] = await Promise.all([
    findFiles(words),
    db.albums
      .filter((a) => matchesWords(a.name, words))
      .limit(MAX_NAMES)
      .toArray(),
    features.people && peopleEnabled()
      ? db.people
          .filter((p) => !p.hidden && !!p.name && matchesWords(p.name, words))
          .limit(MAX_NAMES)
          .toArray()
      : [],
  ]);
  return { files, albums, people };
}

export function PaletteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        // Typing is the only thing to do here, so a phone opens its keyboard too.
        initialFocus={input}
        className="min-h-[70dvh] md:top-[18%] md:min-h-0 md:max-w-xl md:translate-y-0 md:gap-0 md:p-0"
      >
        <DialogTitle className="sr-only">{t("palette.open")}</DialogTitle>
        {open ? <Body input={input} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ input, onClose }: { input: RefObject<HTMLInputElement | null>; onClose: () => void }) {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const id = useId();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const text = useDeferredValue(query.trim());
  const { data: found, loading } = useLive(`palette:${text}`, () => find(text), NOTHING);

  const to = (path: string) => {
    onClose();
    router.push(path as Route);
  };
  const byName =
    (route: AppRoute, icon: LucideIcon, kind: string) => (item: { id: string; name: string | null }) => ({
      key: item.id,
      label: item.name ?? "",
      detail: kind,
      lead: <IconTile icon={icon} className="size-9" iconClassName="size-4.5" />,
      go: () => to(`${localeHref(locale, route)}?id=${encodeURIComponent(item.id)}`),
    });
  const wanted = searchText(text);
  const hits: Hit[] = [
    ...ALL_NAV.filter((n) => !wanted || searchText(t(n.label)).includes(wanted)).map((n) => {
      return {
        key: n.href,
        label: t(n.label),
        lead: <IconTile icon={n.icon} className="size-9" iconClassName="size-4.5" />,
        go: () => to(localeHref(locale, n.href)),
      };
    }),
    ...found.albums.map(byName(ROUTES.albums, BookImage, t("app.albums"))),
    ...found.people.map(byName(ROUTES.people, UsersRound, t("app.people"))),
    ...found.files.map((f) => ({
      key: f.id,
      label: f.name,
      detail: `${fmt.date(f.date, { dateStyle: "medium" })}, ${formatBytes(f.size)}`,
      lead: <FileThumb entry={f} className="size-9 rounded-lg" iconClassName="size-4" />,
      go: () => {
        const folder = f.path.split("/").slice(0, -1).join("/");
        const search = new URLSearchParams({ source: f.sourceId, path: folder, open: f.id });
        to(`${localeHref(locale, ROUTES.files)}?${search.toString()}`);
      },
    })),
  ];
  const current = Math.min(at, hits.length - 1);

  return (
    <>
      <div className="flex items-center gap-3 rounded-(--control-radius) bg-muted px-4 md:rounded-none md:border-b md:bg-transparent md:px-5">
        <Search aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={hits[current] ? `${id}-${String(current)}` : undefined}
          aria-label={t("palette.placeholder")}
          placeholder={t("palette.placeholder")}
          autoComplete="off"
          enterKeyHint="go"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (step && hits.length) {
              e.preventDefault();
              const next = (current + step + hits.length) % hits.length;
              setAt(next);
              document.getElementById(`${id}-${String(next)}`)?.scrollIntoView({ block: "nearest" });
            } else if (e.key === "Enter") {
              e.preventDefault();
              hits[current]?.go();
            }
          }}
          className="h-11 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground md:h-15 md:text-base"
        />
      </div>
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={t("palette.open")}
        className="-mx-2 content-start md:mx-0 md:max-h-96 md:overflow-y-auto md:p-2.5"
      >
        {hits.map((h, i) => (
          <li
            key={h.key}
            id={`${id}-${String(i)}`}
            role="option"
            aria-selected={i === current}
            onPointerMove={() => i !== current && setAt(i)}
            onClick={h.go}
            className={cn(
              "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2.5 font-medium md:min-h-12",
              i === current && "md:bg-accent",
            )}
          >
            <span aria-hidden="true" className="grid w-9 shrink-0 place-items-center">
              {h.lead}
            </span>
            <span className="min-w-0 flex-1 truncate text-[0.9375rem] md:text-sm">{h.label}</span>
            {h.detail ? (
              <span className="shrink-0 text-xs text-muted-foreground nums">{h.detail}</span>
            ) : null}
            <CornerDownLeft
              aria-hidden="true"
              className={cn(
                "hidden size-3.5 shrink-0 text-muted-foreground md:block",
                i !== current && "invisible",
              )}
            />
          </li>
        ))}
      </ul>
      {hits.length === 0 && !loading ? (
        <p role="status" className="px-4 py-10 text-center text-muted-foreground">
          {t("files.noResults", { query: text })}
        </p>
      ) : null}
    </>
  );
}
