import { getMeta, libraryDb } from "@/features/library";
import { telegram } from "@/infrastructure/telegram";
import { BOT_STARTED, shareBot } from "./bot";

/**
 * The encrypted pieces of a link stay in the chat with the share bot after the
 * link ended. Telegram lets a bot delete only messages of the last two days, so
 * the app does it: it is the person's own chat.
 */

const DAY = 86_400_000;
/** No link works longer than 30 days: older pieces belong to none, whichever device made them. */
const LONGEST = 31 * DAY;
const PAGES = 40;
const CLEANED = "shareChatCleanedAt";
const PIECE = /^shk-share:([A-Za-z0-9_-]{22}):\d{1,4}$/;

/** Which of these messages belong to a link that ended. A link this device does not know may be another's: kept. */
export function endedPieces(
  messages: readonly { messageId: number; caption: string; date: number }[],
  ended: ReadonlySet<string>,
  now: number,
): number[] {
  return messages
    .filter((m) => {
      const id = PIECE.exec(m.caption.trim())?.[1];
      return id !== undefined && (ended.has(id) || m.date < now - LONGEST);
    })
    .map((m) => m.messageId);
}

/** Deletes the pieces of links that ended; once a day, or at once after a link was revoked. */
export async function cleanShareChat(force = false): Promise<number> {
  const now = Date.now();
  if (!(await getMeta<boolean>(BOT_STARTED))) return 0;
  if (!force && ((await getMeta<number>(CLEANED)) ?? 0) > now - DAY) return 0;
  const shares = await libraryDb().shares.toArray();
  const ended = new Set(shares.filter((s) => s.expiresAt < now).map((s) => s.id));
  const tg = telegram();
  let chatId: number | null = null;
  const gone: number[] = [];
  let offsetId: number | null = 0;
  for (let page = 0; page < PAGES && offsetId !== null; page += 1) {
    const found: Awaited<ReturnType<typeof tg.searchDocuments>> = await tg.searchDocuments({
      chatId: shareBot(),
      ...(offsetId ? { offsetId } : {}),
    });
    chatId ??= found.items[0]?.chatId ?? null;
    gone.push(...endedPieces(found.items, ended, now));
    offsetId = found.nextOffsetId;
  }
  if (chatId !== null && gone.length) await tg.deleteMessages(chatId, gone);
  await libraryDb().meta.put({ key: CLEANED, value: now });
  return gone.length;
}
