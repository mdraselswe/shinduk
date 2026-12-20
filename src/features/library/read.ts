import type { EntityTable } from "dexie";

/**
 * Reading many rows. Dexie reads a plain table or index range in one go, but
 * walks row by row as soon as `.filter()`, `.each()` or `.anyOf()` is added,
 * which takes about four times as long in a library of 20,000 files. So: read
 * the range, then filter in JavaScript.
 */

/** Rows read at once by eachRow: big enough to be quick, small enough for a phone's memory. */
const CHUNK = 2000;

/** Visits every row of a table, for counts and sums that keep nothing. */
export async function eachRow<T extends { id: string }>(
  table: EntityTable<T, "id">,
  visit: (row: T) => void,
  chunk = CHUNK,
): Promise<void> {
  let rows = await table.limit(chunk).toArray();
  for (;;) {
    for (const row of rows) visit(row);
    const last = rows.at(-1);
    if (!last || rows.length < chunk) return;
    rows = await table.where(":id").above(last.id).limit(chunk).toArray();
  }
}

/** Every row whose `index` is one of `values`, grouped in the order of `values`. */
export async function rowsWith<T extends { id: string }>(
  table: EntityTable<T, "id">,
  index: string,
  values: readonly string[],
): Promise<T[]> {
  const groups = await Promise.all(values.map((value) => table.where(index).equals(value).toArray()));
  return groups.flat();
}
