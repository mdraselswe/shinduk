"use client";

import { ArrowDownNarrowWide, ArrowDownWideNarrow, ArrowUpDown } from "lucide-react";
import { useState } from "react";
import { ActionMenu, type MenuAnchor } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { useT } from "@/i18n/client";
import { SORT_KEYS, type ListSortKey, type Sort } from "../sort";

/** What to sort by, and a button that turns the order around. */
export function SortControl({ sort, onSort }: { sort: Sort; onSort: (sort: Sort) => void }) {
  const t = useT();
  const Icon = sort.reverse ? ArrowDownNarrowWide : ArrowDownWideNarrow;
  return (
    <div className="flex items-center gap-2">
      <Segmented
        label={t("files.sort")}
        value={sort.key}
        onChange={(key) => onSort({ key, reverse: false })}
        options={SORT_KEYS.map((k) => ({ value: k, label: t(`files.sort.${k}`) }))}
        className="flex-1"
      />
      <Button
        variant="outline"
        size="icon"
        aria-pressed={sort.reverse}
        aria-label={t("files.sort.reverse")}
        title={t("files.sort.reverse")}
        onClick={() => onSort({ ...sort, reverse: !sort.reverse })}
      >
        <Icon aria-hidden="true" className="size-5" />
      </Button>
    </div>
  );
}

/** One button with the same choices in a menu, for screens without a filter panel. */
export function SortButton({
  keys,
  sort,
  onSort,
}: {
  keys: readonly ListSortKey[];
  sort: Sort;
  onSort: (sort: Sort) => void;
}) {
  const t = useT();
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="icon"
        aria-label={t("files.sort")}
        title={t("files.sort")}
        aria-haspopup="menu"
        onClick={(e) => {
          setAnchor(e.currentTarget);
          setOpen(true);
        }}
      >
        <ArrowUpDown aria-hidden="true" className="size-5" />
      </Button>
      <ActionMenu
        open={open}
        anchor={anchor}
        onClose={() => setOpen(false)}
        title={t("files.sort")}
        actions={[
          ...keys.map((key) => ({
            key,
            label: t(`files.sort.${key}`),
            checked: sort.key === key,
            onSelect: () => onSort({ key, reverse: false }),
          })),
          {
            key: "reverse",
            label: t("files.sort.reverse"),
            checked: sort.reverse,
            divide: true,
            onSelect: () => onSort({ ...sort, reverse: !sort.reverse }),
          },
        ]}
      />
    </>
  );
}
