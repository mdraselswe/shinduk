import type { FileEntry } from "@/features/library";

/**
 * The same photo backed up from a phone and a PC is one Telegram copy but two
 * library entries (ADR 0008). Photos shows it once; Files still shows every
 * place it is in. Pure, for tests.
 */

export interface OneOfEach {
  /** One entry for each content, in the order given. */
  items: FileEntry[];
  /** For an entry that stands for others: all of them, itself first. */
  copies: Map<string, FileEntry[]>;
}

const contentKey = (f: FileEntry): string | null => {
  if (f.hash) return `h:${f.hash}`;
  const first = f.parts[0];
  return first ? `m:${String(first.chatId)}:${String(first.messageId)}` : null;
};

/** Which copy stands for the rest: a starred one, then the one known best (size on screen), then the first up. */
function better(a: FileEntry, b: FileEntry): boolean {
  if (Boolean(a.favorite) !== Boolean(b.favorite)) return Boolean(a.favorite);
  if (Boolean(a.width) !== Boolean(b.width)) return Boolean(a.width);
  return a.uploadedAt < b.uploadedAt;
}

export function oneOfEach(entries: readonly FileEntry[]): OneOfEach {
  const groups = new Map<string, FileEntry[]>();
  const order: (FileEntry | string)[] = [];
  for (const entry of entries) {
    const key = contentKey(entry);
    if (!key) {
      order.push(entry);
      continue;
    }
    const group = groups.get(key);
    if (group) group.push(entry);
    else {
      groups.set(key, [entry]);
      order.push(key);
    }
  }
  const items: FileEntry[] = [];
  const copies = new Map<string, FileEntry[]>();
  for (const slot of order) {
    if (typeof slot !== "string") {
      items.push(slot);
      continue;
    }
    const group = groups.get(slot) ?? [];
    let pick = group[0];
    for (const f of group) if (pick && better(f, pick)) pick = f;
    if (!pick) continue;
    items.push(pick);
    if (group.length > 1) {
      const chosen = pick;
      copies.set(pick.id, [chosen, ...group.filter((f) => f !== chosen)]);
    }
  }
  return { items, copies };
}

/** The entries with every copy they stand for: what a delete or a star in Photos acts on. */
export function withCopies(entries: readonly FileEntry[], copies: Map<string, FileEntry[]>): FileEntry[] {
  const seen = new Set<string>();
  const out: FileEntry[] = [];
  for (const entry of entries) {
    for (const f of copies.get(entry.id) ?? [entry]) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push(f);
    }
  }
  return out;
}
