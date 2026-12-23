/**
 * A started download's ticket, remembered in this browser: a link that works
 * once must not be used up by a lost connection or a closed tab. The relay
 * takes a ticket for six hours.
 */

export interface Ticket {
  ticket: string;
  pieces: number;
}

const KEEP_MS = 5.5 * 3_600_000;
const keyOf = (id: string) => `shareTicket:${id}`;

export function keepTicket(id: string, ticket: Ticket, now = Date.now()): void {
  try {
    localStorage.setItem(keyOf(id), JSON.stringify({ ...ticket, until: now + KEEP_MS }));
  } catch {
    // Private windows may refuse storage: the download still works, only not after a reload.
  }
}

export function keptTicket(id: string, now = Date.now()): Ticket | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(id)) ?? "null") as (Ticket & { until: number }) | null;
    return kept && kept.until > now ? { ticket: kept.ticket, pieces: kept.pieces } : null;
  } catch {
    return null;
  }
}

export function forgetTicket(id: string): void {
  try {
    localStorage.removeItem(keyOf(id));
  } catch {
    // Nothing was kept.
  }
}
