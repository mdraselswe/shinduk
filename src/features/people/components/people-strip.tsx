"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { Route } from "next";
import { ROUTES } from "@/config/routes";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { use } from "react";
import { LibraryReady } from "@/features/files";
import { usePeople, usePeopleOn } from "../use-people";
import { Skeleton } from "@/components/ui/skeleton";
import { FaceAvatar } from "./face-avatar";

const SHOWN = 12;

/** The Photos screen's row of people: tap someone to see their photos. */
export function PeopleStrip() {
  const on = usePeopleOn();
  // The photos come first: this reads every face, which would hold them up.
  const ready = use(LibraryReady);
  if (!on) return null;
  return ready ? <Strip /> : <StripSkeleton />;
}

function Strip() {
  const t = useT();
  const locale = useLocale();
  const { data: people, loading } = usePeople();
  // A small library may have nobody in two photos yet: then the clear single faces lead.
  const data = [...people.main, ...people.singles];
  if (data.length === 0) return loading ? <StripSkeleton /> : null;
  const base = localeHref(locale, ROUTES.people);
  return (
    <section aria-labelledby="people-h" className="pt-1 pb-2 md:pb-4">
      <div className="mb-1.5 flex items-center justify-between px-4 md:px-0">
        <h2 id="people-h" className="text-[1.0625rem] font-bold">
          {t("people.title")}
        </h2>
        <Link
          href={base as Route}
          className="-mr-2 flex h-9 items-center gap-0.5 rounded-(--control-radius) px-2 text-[0.8125rem] font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("people.all")}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <ul className="no-scrollbar flex snap-x scroll-px-4 gap-2.5 overflow-x-auto overscroll-x-contain px-4 py-1.5 pb-3 md:-mx-1 md:px-1">
        {data.slice(0, SHOWN).map(({ person, cover, files }) => (
          <li key={person.id} className="shrink-0 snap-start">
            <Link
              href={`${base}?id=${person.id}` as Route}
              className="group flex items-center gap-2.5 rounded-xl bg-card p-1.5 pr-4 shadow-(--shadow-control) transition-[translate,box-shadow,scale] duration-(--motion-base) ease-(--ease-ui) outline-none hover:shadow-(--shadow-control-hover) focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] md:hover:-translate-y-0.5"
            >
              <FaceAvatar face={cover} className="size-11 shrink-0" />
              <span className="grid max-w-32 text-sm leading-tight">
                {person.name ? <span className="truncate font-bold">{person.name}</span> : null}
                <span className="truncate text-xs font-medium text-muted-foreground nums">
                  {t("people.photos", { count: files.length })}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Keeps the row's place, so the photos below don't jump when the people arrive. */
function StripSkeleton() {
  return (
    <div aria-hidden="true" className="pt-1 pb-2 md:pb-4">
      <div className="mb-1.5 flex h-9 items-center px-4 md:px-0">
        <Skeleton className="h-5 w-24 rounded" />
      </div>
      <div className="flex gap-2.5 overflow-hidden px-4 py-1.5 pb-3 md:-mx-1 md:px-1">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-36 shrink-0 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
