"use client";

import {
  Download,
  EyeOff,
  Loader2,
  MoreHorizontal,
  Pencil,
  Share2,
  UserRoundX,
  UsersRound,
  X,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { Screen } from "@/components/app/screen";
import { ActionMenu, type Action, type MenuAnchor } from "@/components/ui/action-menu";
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
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/config";
import { ROUTES } from "@/config/routes";
import {
  FileViewer,
  PhotoTimeline,
  SelectionBar,
  useEntryActions,
  useFileActions,
  useFileMenu,
  useSelection,
} from "@/features/files";
import { groupByMonth } from "@/features/library";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import {
  lookAlikes,
  mergePeople,
  removeFace,
  removeFromPerson,
  undoMerge,
  renamePerson,
  setPeopleEnabled,
  setPersonHidden,
  type PersonSummary,
} from "../people-store";
import { useIndexerState, usePeople, usePeopleOn, useScanProgress } from "../use-people";
import { FaceAvatar } from "./face-avatar";

export function PeopleScreen() {
  const on = usePeopleOn();
  const id = useSearchParams().get("id");
  if (id) return <PersonView id={id} />;
  return <PeopleList on={on} />;
}

function useHref() {
  const locale = useLocale();
  const base = localeHref(locale, ROUTES.people);
  return (id?: string | null) => (id ? `${base}?id=${id}` : base) as Route;
}

function Progress() {
  const t = useT();
  const fmt = useFormatter();
  const { data } = useScanProgress();
  const { running } = useIndexerState();
  if (data.total === 0) return null;
  const done = data.done >= data.total;
  return (
    <p className="mb-4 flex w-fit items-center gap-2 rounded-(--control-radius) bg-tint px-4 py-2 text-[0.8125rem] font-medium">
      {running && !done ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : null}
      <span className="nums" aria-live="polite">
        {done
          ? t("people.scanDone", { total: fmt.number(data.total) })
          : t("people.scanning", { done: fmt.number(data.done), total: fmt.number(data.total) })}
        {" · "}
        {t("people.facesFound", { count: data.faces })}
      </span>
    </p>
  );
}

function PeopleList({ on }: { on: boolean }) {
  const t = useT();
  const [showHidden, setShowHidden] = useState(false);
  const { data: people, loading } = usePeople();
  const data = showHidden ? people.hidden : people.main;
  const once = showHidden ? [] : people.singles;

  return (
    <Screen
      title={showHidden ? t("people.hidden") : t("people.title")}
      {...(showHidden ? { onBack: () => setShowHidden(false) } : {})}
      actions={
        on && !showHidden ? (
          <Button
            variant="outline"
            size="icon"
            onClick={() => setShowHidden(true)}
            aria-label={t("people.hidden")}
            title={t("people.hidden")}
          >
            <EyeOff aria-hidden="true" className="size-5" />
          </Button>
        ) : undefined
      }
    >
      {!on ? (
        <EmptyState
          art={<UsersRound aria-hidden="true" className="size-16 text-primary" />}
          title={t("people.off")}
          body={t("people.offBody")}
          action={<Button onClick={() => setPeopleEnabled(true)}>{t("people.turnOn")}</Button>}
        />
      ) : (
        <>
          {showHidden ? null : <Progress />}
          {loading ? (
            <PeopleGridSkeleton />
          ) : data.length === 0 && once.length === 0 ? (
            <EmptyState
              art={<UsersRound aria-hidden="true" className="size-16 text-primary" />}
              title={showHidden ? t("people.hiddenNone") : t("people.empty")}
              {...(showHidden ? {} : { body: t("people.emptyBody") })}
            />
          ) : (
            <div className="appear">
              {data.length ? <PeopleGrid people={data} /> : null}
              {once.length ? (
                <section aria-labelledby="once-h" className="pt-2">
                  <h2 id="once-h" className="px-1 text-[1.0625rem] font-bold">
                    {t("people.once")}
                  </h2>
                  <p className="px-1 pt-0.5 pb-4 text-[0.8125rem] text-muted-foreground">
                    {t("people.onceBody")}
                  </p>
                  <PeopleGrid people={once} />
                </section>
              ) : null}
            </div>
          )}
        </>
      )}
    </Screen>
  );
}

function PeopleGrid({ people }: { people: readonly PersonSummary[] }) {
  const t = useT();
  const href = useHref();
  return (
    <ul className="grid grid-cols-2 gap-3 pb-6 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] md:gap-5">
      {people.map(({ person, cover, files }) => (
        <li key={person.id}>
          <Link
            href={href(person.id)}
            className="group block rounded-3xl bg-card px-3 pt-5 pb-4 text-center shadow-(--shadow-card) transition-[translate,box-shadow,scale] duration-(--motion-base) ease-(--ease-ui) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] md:hover:-translate-y-1 md:hover:shadow-(--shadow-card-hover)"
          >
            <FaceAvatar face={cover} className="mx-auto size-24 md:size-28" />
            <span className="mt-3 block truncate text-[0.9375rem] font-bold">
              {person.name ?? <span className="text-muted-foreground">{t("people.unnamed")}</span>}
            </span>
            <span className="block text-xs text-muted-foreground nums">
              {t("people.photos", { count: files.length })}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function PeopleGridSkeleton() {
  const t = useT();
  return (
    <div
      role="status"
      aria-label={t("app.loading")}
      className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] md:gap-5"
    >
      {Array.from({ length: 9 }, (_, i) => (
        <div
          key={i}
          className="grid justify-items-center gap-3 rounded-3xl bg-card px-3 pt-5 pb-6 shadow-(--shadow-card)"
        >
          <Skeleton className="size-24 rounded-full md:size-28" />
          <Skeleton className="h-3.5 w-16 rounded" />
        </div>
      ))}
    </div>
  );
}

function PersonView({ id }: { id: string }) {
  const t = useT();
  const router = useRouter();
  const href = useHref();
  const { data: people, loading } = usePeople();
  const everyone = [...people.main, ...people.hidden, ...people.singles];
  const me = everyone.find((p) => p.person.id === id);

  const [viewing, setViewing] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [merging, setMerging] = useState(false);
  const [fixing, setFixing] = useState(false);
  /** Same person, with a way back: a wrong tap can be taken back from the toast. */
  const mergeWithUndo = async (into: string, from: string) => {
    const undo = await mergePeople(into, from);
    if (!undo) return;
    toast.success(t("people.merged"), {
      duration: 8000,
      action: {
        label: t("people.undo"),
        onClick: () => {
          void undoMerge(undo).then(() => {
            toast(t("people.unmerged"));
            router.replace(href(undo.into.id));
          });
        },
      },
    });
  };
  const [menuAt, setMenuAt] = useState<MenuAnchor | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const actions = useFileActions();
  const confirm = useConfirm();
  const entryActions = useEntryActions(actions);
  const files = me?.files ?? [];
  const months = groupByMonth(files, site.i18n.timeZone);
  const selection = useSelection(files);
  const menu = useFileMenu(entryActions, (entry) => selection.toggle(entry.id));
  const jumpRef = useRef<((key: string) => void) | null>(null);
  const back = () => router.push(href());

  if (!me) {
    return (
      <Screen title={t("people.title")} onBack={back}>
        {loading ? <PeopleGridSkeleton /> : <EmptyState title={t("people.gone")} />}
      </Screen>
    );
  }

  const { person } = me;
  const name = person.name ?? t("people.unnamedTitle");
  const similar = lookAlikes(person, people.main);
  const more: Action[] = [
    { key: "name", label: t("people.name"), icon: Pencil, onSelect: () => setNaming(true) },
    { key: "merge", label: t("people.merge"), icon: UsersRound, onSelect: () => setMerging(true) },
    { key: "faces", label: t("people.fixFaces"), icon: UserRoundX, onSelect: () => setFixing(true) },
    {
      key: "hide",
      label: person.hidden ? t("people.unhide") : t("people.hide"),
      icon: EyeOff,
      divide: true,
      onSelect: () => {
        if (person.hidden) return void setPersonHidden(person.id, false);
        confirm.ask({
          title: t("people.hideTitle", { name }),
          body: t("people.hideBody"),
          confirmLabel: t("people.hideYes"),
          onConfirm: async () => {
            await setPersonHidden(person.id, true);
            toast.success(t("people.hiddenToast"));
            back();
          },
        });
      },
    },
  ];
  const bulk: Action[] = [
    {
      key: "share",
      label: t("files.share"),
      icon: Share2,
      onSelect: () => actions.share(selection.entries),
    },
    {
      key: "download",
      label: t("files.download"),
      icon: Download,
      onSelect: () => actions.download(selection.entries),
    },
    {
      key: "not",
      label: t("people.notThem"),
      icon: UserRoundX,
      onSelect: () => {
        const ids = selection.entries.map((f) => f.id);
        confirm.ask({
          title: t("people.notThemTitle", { count: ids.length, name }),
          body: t("people.notThemBody"),
          confirmLabel: t("people.notThemYes"),
          destructive: true,
          onConfirm: async () => {
            await removeFromPerson(person.id, ids);
            selection.clear();
            toast.success(t("people.removed"));
          },
        });
      },
    },
  ];

  return (
    <Screen
      title={name}
      sub={t("people.photos", { count: files.length })}
      onBack={back}
      flush
      actions={
        <>
          {files.length ? (
            <Button
              variant="outline"
              size="icon"
              onClick={() => actions.share(files, person.name ?? t("people.title"))}
              aria-label={t("people.share")}
              title={t("people.share")}
            >
              <Share2 aria-hidden="true" className="size-5" />
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon"
            onClick={() => setNaming(true)}
            aria-label={t("people.name")}
            title={t("people.name")}
          >
            <Pencil aria-hidden="true" className="size-5" />
          </Button>
          <Button
            ref={moreRef}
            variant="outline"
            size="icon"
            onClick={() => moreRef.current && setMenuAt(moreRef.current)}
            aria-label={t("common.more")}
            title={t("common.more")}
          >
            <MoreHorizontal aria-hidden="true" className="size-5" />
          </Button>
        </>
      }
    >
      {similar.length ? (
        <section aria-labelledby="same-h" className="px-4 pt-2 pb-4 md:px-0">
          <h2 id="same-h" className="mb-3 text-[1.0625rem] font-bold">
            {t("people.same")}
          </h2>
          <ul className="-mx-4 no-scrollbar flex gap-3 overflow-x-auto px-4 pb-3">
            {similar.map((o) => (
              <li
                key={o.person.id}
                className="flex shrink-0 items-center gap-2.5 rounded-xl bg-card p-1.5 shadow-(--shadow-control)"
              >
                <FaceAvatar face={o.cover} className="size-9" />
                <span className="max-w-24 truncate text-sm font-semibold">
                  {o.person.name ?? t("people.photos", { count: o.files.length })}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void mergeWithUndo(person.id, o.person.id)}
                >
                  {t("people.sameYes")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {files.length ? (
        <PhotoTimeline
          months={months}
          selection={selection}
          onOpen={(entry) => setViewing(entry.id)}
          onMenu={menu.open}
          jumpRef={jumpRef}
        />
      ) : (
        <EmptyState title={t("people.gone")} />
      )}

      <SelectionBar selection={selection} actions={bulk} />
      {menu.menu}
      <FileViewer
        items={files}
        viewing={viewing}
        onView={setViewing}
        toolsFor={entryActions}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
      {confirm.dialog}
      <ActionMenu
        open={menuAt !== null}
        anchor={menuAt}
        onClose={() => setMenuAt(null)}
        title={name}
        actions={more}
      />
      <NameDialog
        open={naming}
        onOpenChange={setNaming}
        current={person.name ?? ""}
        onSave={(name) => renamePerson(person.id, name)}
      />
      <FacesDialog
        open={fixing}
        onOpenChange={setFixing}
        me={me}
        title={t("people.fixFacesTitle", { name })}
      />
      <MergeDialog
        open={merging}
        onOpenChange={setMerging}
        people={[...people.main, ...people.singles].filter((p) => p.person.id !== person.id)}
        onPick={(other) =>
          // The named one (or the bigger one) keeps their page.
          void (async () => {
            const keep = other.person.name && !person.name ? other.person.id : person.id;
            const drop = keep === person.id ? other.person.id : person.id;
            setMerging(false);
            await mergeWithUndo(keep, drop);
            if (keep !== person.id) router.replace(href(keep));
          })()
        }
      />
    </Screen>
  );
}

function NameDialog({
  open,
  onOpenChange,
  current,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string;
  onSave: (name: string) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState(current);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(current);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("people.name")}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onSave(name).then(() => {
              toast.success(t("people.named"));
              onOpenChange(false);
            });
          }}
        >
          <Input
            autoFocus
            value={name}
            maxLength={60}
            autoComplete="off"
            aria-label={t("people.nameLabel")}
            onChange={(e) => setName(e.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit">{t("common.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MergeDialog({
  open,
  onOpenChange,
  people,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  people: readonly PersonSummary[];
  onPick: (person: PersonSummary) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("people.mergePick")}</DialogTitle>
        </DialogHeader>
        {people.length ? (
          <ul className="-mx-2 grid max-h-[60dvh] grid-cols-3 gap-x-2 gap-y-4 overflow-y-auto px-2 py-1 sm:grid-cols-4">
            {people.map((p) => (
              <li key={p.person.id}>
                <button
                  type="button"
                  onClick={() => onPick(p)}
                  className="block w-full rounded-xl text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FaceAvatar face={p.cover} className="mx-auto size-18" />
                  <span className="mt-1.5 block truncate text-xs font-medium">
                    {p.person.name ?? t("people.photos", { count: p.files.length })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("people.empty")}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Faces drawn at a time: someone in thousands of photos would fill the phone's memory. */
const FACES_SHOWN = 60;

/** Every face of one person: take out the ones that aren't them. */
function FacesDialog({
  open,
  onOpenChange,
  me,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: PersonSummary;
  title: string;
}) {
  const t = useT();
  const [limit, setLimit] = useState(FACES_SHOWN);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("people.fixFacesBody")}</DialogDescription>
        </DialogHeader>
        <ul className="-mx-2 grid max-h-[60dvh] grid-cols-3 gap-x-2 gap-y-4 overflow-y-auto px-2 py-1 sm:grid-cols-4">
          {me.faces.slice(0, limit).map((face) => (
            <li key={face.id} className="grid justify-items-center gap-1.5">
              <FaceAvatar face={face} className="size-18" />
              <Button
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                disabled={me.faces.length <= 1}
                onClick={() => void removeFace(face.id).then(() => toast.success(t("people.removed")))}
              >
                <X aria-hidden="true" />
                {t("people.notThemShort")}
              </Button>
            </li>
          ))}
        </ul>
        {me.faces.length > limit ? (
          <Button variant="outline" onClick={() => setLimit(limit + FACES_SHOWN)}>
            {t("common.showMore")}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
