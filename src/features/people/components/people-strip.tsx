"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { Route } from "next";
import { ROUTES } from "@/config/routes";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { usePeople, usePeopleOn, useSinglePeople } from "../use-people";
import { FaceAvatar } from "./face-avatar";

const SHOWN = 12;

/** The Photos screen's row of people: tap someone to see their photos. */
export function PeopleStrip() {
  const on = usePeopleOn();
  if (!on) return null;
  return <Strip />;
}

function Strip() {
  const t = useT();
  const locale = useLocale();
  const main = usePeople();
  const singles = useSinglePeople();
  // A small library may have nobody in two photos yet: then the clear single faces lead.
  const data = main.data.length ? [...main.data, ...singles.data] : singles.data;
  if (data.length === 0) return null;
  const base = localeHref(locale, ROUTES.people);
  return (
    <section aria-labelledby="people-h" className="pt-3 pb-2 md:pt-0 md:pb-4">
      <div className="mb-2 flex items-center justify-between px-4 md:px-0">
        <h2 id="people-h" className="text-[0.9375rem] font-semibold md:text-sm">
          {t("people.title")}
        </h2>
        <Link
          href={base as Route}
          className="-mr-2 flex h-9 items-center gap-0.5 rounded-md px-2 text-[0.8125rem] font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs"
        >
          {t("people.all")}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <ul className="no-scrollbar flex snap-x scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 md:px-0">
        {data.slice(0, SHOWN).map(({ person, cover, files }) => (
          <li key={person.id} className="w-18 shrink-0 snap-start md:w-20">
            <Link
              href={`${base}?id=${person.id}` as Route}
              className="group block rounded-lg text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <FaceAvatar
                face={cover}
                className="mx-auto size-16 transition-transform duration-(--motion-fast) group-active:scale-95 md:size-18"
              />
              <span className="mt-1.5 block truncate text-xs font-medium">
                {person.name ?? <span className="text-muted-foreground nums">{files.length}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
