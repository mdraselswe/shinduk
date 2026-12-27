// Must run before mtcute loads: adds "base64url" to the browser Buffer polyfill.
import "./buffer-base64url";
import type * as Mt from "@mtcute/web";
import type { Message, Peer, Photo, RawDocument, TelegramClient, User } from "@mtcute/web";
import type {
  MediaFilter,
  SentCode,
  SendDocumentInput,
  SentCodeKind,
  TelegramGateway,
  TgDialog,
  TgDocument,
  TgTopic,
  TgUser,
} from "./types";
import { onlyWhenBack } from "./network-events";
import { onceMoreWhenStale, isStaleReference, Remembered } from "./remembered";
import { isExpiredUpload, RESUMABLE_FROM, uploadResumable, usableCheckpoint } from "./resumable-upload";
import { TgAuthError, UploadExpiredError } from "./types";

/**
 * mtcute implementation of TelegramGateway. The client and mtcute itself are
 * loaded lazily (dynamic import), so pages that never touch Telegram (the
 * landing page, share pages) don't download the MTProto stack.
 */

type Mtcute = typeof Mt;

export interface GatewayOptions {
  apiId: number | undefined;
  apiHash: string | undefined;
  testMode: boolean;
  /** IndexedDB database name for the session. */
  storageName: string;
  appVersion: string;
}

const MESSAGE_CACHE = 400;
/** Parts on their way per upload connection (as mtcute does). */
const REQUESTS_PER_CONNECTION = 3;
/** Whole files come in parts of 1 MB, the most Telegram gives at once. */
const DOWNLOAD_PART_KB = 1024;
/** A video waits this long when Telegram says "not now", instead of stopping with an error. */
const DOWNLOAD_WAIT_MS = 30_000;

const captionOf = ({ caption }: Pick<SendDocumentInput, "caption">) =>
  typeof caption === "function" ? caption() : caption;

/** How long a client that is being replaced gets to close. */
const CLOSE_WAIT_MS = 3000;
/** Telegram may drop the first parts of a send that takes longer than this. */
const PARTS_MAY_GO_MS = 60 * 60_000;

/** The message is gone, or has no file: asking again will not help. */
class NoFileError extends Error {}

const messageKey = (chatId: number, messageId: number) => `${String(chatId)}:${String(messageId)}`;

export function createGateway(options: GatewayOptions): TelegramGateway {
  let mtPromise: Promise<Mtcute> | null = null;
  let clientPromise: Promise<TelegramClient> | null = null;
  let password: { hint: string | null } | null = null;
  const messages = new Remembered<Message>(MESSAGE_CACHE);

  const configured = Boolean(options.apiId && options.apiHash);

  const mt = () => (mtPromise ??= import("@mtcute/web"));

  const clientOptions = () => {
    if (!options.apiId || !options.apiHash) throw new TgAuthError("NOT_CONFIGURED");
    return {
      apiId: options.apiId,
      apiHash: options.apiHash,
      storage: options.storageName,
      testMode: options.testMode,
      initConnectionOptions: {
        deviceModel: deviceModel(),
        systemVersion: navigator.platform || "Web",
        appVersion: options.appVersion,
        langCode: document.documentElement.lang || "en",
      },
      logLevel: 1,
    };
  };

  /**
   * While a QR sign-in runs, it owns the session database: the normal client
   * waits for it to close instead of opening the same storage twice.
   */
  let qrRun: Promise<void> | null = null;

  const openClient = (): Promise<TelegramClient> =>
    (async () => {
      // Read synchronously, at creation: a QR run that starts later waits for this client instead.
      if (qrRun) await qrRun;
      const { TelegramClient, WebPlatform } = await mt();
      const tg = new TelegramClient({
        ...clientOptions(),
        platform: onlyWhenBack(new WebPlatform()),
        // Shinduk never needs chat updates; skipping them saves traffic and work.
        disableUpdates: true,
      });
      await tg.connect();
      return tg;
    })();

  /** Makes this the client everyone uses; one that can't connect is forgotten, so the next call tries again. */
  const adoptClient = (opening: Promise<TelegramClient>) => {
    const mine = opening.catch((error: unknown) => {
      if (clientPromise === mine) clientPromise = null;
      throw error;
    });
    clientPromise = mine;
    return mine;
  };

  const client = () => clientPromise ?? adoptClient(openClient());

  /**
   * QR sign-in learns the code was scanned from Telegram's updateLoginToken
   * update. The normal client turns updates off, so it only noticed once the
   * code expired (up to 30 s later). This client takes raw updates but runs no
   * update processing, and closes as soon as sign-in ends; the session it
   * saved is what the normal client opens next.
   */
  const qrClient = async () => {
    const { BaseTelegramClient, TelegramClient } = await mt();
    const base = new BaseTelegramClient({ ...clientOptions(), updates: false });
    return new TelegramClient({ client: base, disableUpdates: true });
  };

  const remember = (msg: Message) => {
    messages.set(messageKey(msg.chat.id, msg.id), msg);
    return msg;
  };

  const getMessage = async (chatId: number, messageId: number): Promise<Message | null> => {
    const cached = messages.get(messageKey(chatId, messageId));
    if (cached) return cached;
    const tg = await client();
    const [msg] = await tg.getMessages(chatId, [messageId]);
    return msg ? remember(msg) : null;
  };

  const documentOf = async (chatId: number, messageId: number): Promise<RawDocument | Photo> => {
    const msg = await getMessage(chatId, messageId);
    const media = msg ? asDocument(msg) : null;
    if (!media) throw new NoFileError(`Message ${String(messageId)} has no file`);
    return media;
  };

  /** Uses a message's file; when Telegram's reference to it has run out, once more with a new one. */
  const withFile = <T>(
    chatId: number,
    messageId: number,
    use: (media: RawDocument | Photo) => Promise<T>,
  ): Promise<T> =>
    onceMoreWhenStale(
      async () => use(await documentOf(chatId, messageId)),
      () => messages.delete(messageKey(chatId, messageId)),
    );

  const authError = async (error: unknown): Promise<never> => {
    const { tl } = await mt();
    if (error instanceof TgAuthError) throw error;
    if (tl.RpcError.is(error, "SESSION_PASSWORD_NEEDED")) throw new TgAuthError("PASSWORD_NEEDED");
    if (tl.RpcError.is(error, "PHONE_CODE_INVALID") || tl.RpcError.is(error, "PHONE_CODE_EMPTY"))
      throw new TgAuthError("CODE_INVALID");
    if (tl.RpcError.is(error, "PHONE_CODE_EXPIRED")) throw new TgAuthError("CODE_EXPIRED");
    if (tl.RpcError.is(error, "PASSWORD_HASH_INVALID")) throw new TgAuthError("PASSWORD_INVALID");
    if (
      tl.RpcError.is(error, "PHONE_NUMBER_INVALID") ||
      tl.RpcError.is(error, "PHONE_NUMBER_UNOCCUPIED") ||
      tl.RpcError.is(error, "PHONE_NUMBER_FLOOD")
    )
      throw new TgAuthError("PHONE_INVALID");
    if (tl.RpcError.is(error, "PHONE_NUMBER_BANNED") || tl.RpcError.is(error, "USER_DEACTIVATED_BAN"))
      throw new TgAuthError("BANNED");
    if (tl.RpcError.is(error) && error.code === 420) {
      const seconds = Number(/(\d+)/.exec(error.text)?.[1] ?? "60");
      throw new TgAuthError("FLOOD", seconds);
    }
    if (error instanceof Error && /network|websocket|connect|timeout/i.test(error.message)) {
      throw new TgAuthError("NETWORK", null, error.message);
    }
    throw new TgAuthError("UNKNOWN", null, error instanceof Error ? error.message : String(error));
  };

  /** Sends a big file's parts over the upload connections, carrying on from the last checkpoint. */
  const uploadBigFile = async (
    tg: TelegramClient,
    input: SendDocumentInput & { file: Blob; resume: NonNullable<SendDocumentInput["resume"]> },
  ) => {
    const { Long } = await mt();
    const pool = await tg.getPoolSize("upload");
    const { fileId, parts } = await uploadResumable({
      file: input.file,
      from: input.resume.from,
      newFileId: () => {
        const [high = 0, low = 0] = crypto.getRandomValues(new Int32Array(2));
        return Long.fromBits(low, high).toString();
      },
      sendPart: async ({ fileId: id, index, total, bytes }) => {
        const ok = await tg.call(
          {
            _: "upload.saveBigFilePart",
            fileId: Long.fromString(id),
            filePart: index,
            fileTotalParts: total,
            bytes,
          },
          {
            kind: "upload",
            maxRetryCount: Infinity,
            floodSleepThreshold: Infinity,
            ...(input.signal ? { abortSignal: input.signal } : {}),
          },
        );
        if (!ok) throw new Error(`network: part ${String(index)} was not saved`);
      },
      parallel: pool * REQUESTS_PER_CONNECTION,
      onCheckpoint: input.resume.save,
      onRead: input.resume.read,
      ...(input.onProgress ? { onProgress: input.onProgress } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    return {
      inputFile: {
        _: "inputFileBig" as const,
        id: Long.fromString(fileId),
        parts,
        name: input.fileName,
      },
      size: input.file.size,
      mime: input.mime,
    };
  };

  return {
    configured,
    testMode: options.testMode,

    async currentUser() {
      if (!configured) return null;
      const tg = await client();
      try {
        return toUser(await tg.getMe());
      } catch {
        return null;
      }
    },

    async sendCode(phone) {
      const tg = await client();
      try {
        const sent = await tg.sendCode({ phone });
        if ("phoneCodeHash" in sent) return toSentCode(phone, sent);
        throw new TgAuthError("UNKNOWN", null, "Already signed in");
      } catch (error) {
        return authError(error);
      }
    },

    async resendCode(code) {
      const tg = await client();
      try {
        return toSentCode(
          code.phone,
          await tg.resendCode({ phone: code.phone, phoneCodeHash: code.phoneCodeHash }),
        );
      } catch (error) {
        return authError(error);
      }
    },

    async signIn(code, phoneCode) {
      const tg = await client();
      try {
        return toUser(await tg.signIn({ phone: code.phone, phoneCodeHash: code.phoneCodeHash, phoneCode }));
      } catch (error) {
        return authError(error);
      }
    },

    async checkPassword(pw) {
      const tg = await client();
      try {
        return toUser(await tg.checkPassword(pw));
      } catch (error) {
        return authError(error);
      }
    },

    async passwordHint() {
      const tg = await client();
      if (password) return password.hint;
      const hint = await tg.getPasswordHint().catch(() => null);
      password = { hint };
      return hint;
    },

    async signInQr({ onUrl, onScanned, password: askPassword, onPasswordInvalid, signal }) {
      let finish: () => void = () => undefined;
      const run = new Promise<void>((resolve) => (finish = resolve));
      const before = qrRun;
      const normal = clientPromise;
      qrRun = run;
      clientPromise = null;
      try {
        // One client per session database: let an earlier attempt and the normal client close first.
        await before;
        await (await normal?.catch(() => null))?.destroy();
        signal.throwIfAborted();
        const tg = await qrClient();
        try {
          await tg.connect();
          return toUser(
            await tg.signInQr({
              onUrlUpdated: onUrl,
              ...(onScanned ? { onQrScanned: onScanned } : {}),
              password: askPassword,
              ...(onPasswordInvalid ? { invalidPasswordCallback: onPasswordInvalid } : {}),
              abortSignal: signal,
            }),
          );
        } finally {
          await tg.destroy().catch(() => undefined);
        }
      } catch (error) {
        return authError(error);
      } finally {
        if (qrRun === run) qrRun = null;
        finish();
      }
    },

    async signInTest() {
      const tg = await client();
      return toUser(await tg.startTest());
    },

    async logOut() {
      const tg = await client();
      await tg.logOut().catch(() => undefined);
      messages.clear();
    },

    async findChatByDescriptionMarker(title, marker) {
      const tg = await client();
      for await (const dialog of tg.iterDialogs({ archived: "keep" })) {
        const peer = dialog.peer;
        if (peer.type !== "chat" || peer.title !== title) continue;
        const full = await tg.getFullChat(peer.id).catch(() => null);
        if (full?.bio.includes(marker)) return peer.id;
      }
      return null;
    },

    async createForumGroup(title, description) {
      const tg = await client();
      const chat = await tg.createSupergroup({ title, description, forum: true });
      return chat.id;
    },

    async createGuestGroup(title, description, bot) {
      const tg = await client();
      const chat = await tg.createSupergroup({ title, description });
      try {
        // Posting and deleting the guests' pieces is all the bot does there.
        await tg.editAdminRights({
          chatId: chat.id,
          userId: bot.startsWith("@") ? bot : `@${bot}`,
          rights: {
            deleteMessages: true,
            pinMessages: false,
            changeInfo: false,
            inviteUsers: false,
            banUsers: false,
          },
          rank: "Shinduk",
        });
      } catch (error) {
        // Without the bot the group is of no use: no empty one is left behind.
        await tg.deleteSupergroup(chat.id).catch(() => undefined);
        throw error;
      }
      return chat.id;
    },

    async deleteGroup(chatId) {
      const tg = await client();
      await tg.deleteSupergroup(chatId);
    },

    async createTopic(chatId, title, icon) {
      const tg = await client();
      const msg = await tg.createForumTopic({ chatId, title, ...(icon === undefined ? {} : { icon }) });
      return msg.id;
    },

    async listTopics(chatId) {
      const tg = await client();
      const topics: TgTopic[] = [];
      for await (const topic of tg.iterForumTopics(chatId)) topics.push({ id: topic.id, title: topic.title });
      return topics;
    },

    async renameTopic(chatId, topicId, title) {
      const tg = await client();
      await tg.editForumTopic({ chatId, topicId, title });
    },

    reconnect() {
      const old = clientPromise;
      if (!old || qrRun) return;
      const closed = old.then((tg) => tg.destroy()).catch(() => undefined);
      // A connection that is stuck may never close: its successor doesn't wait for it long.
      const waited = new Promise<void>((resolve) => setTimeout(resolve, CLOSE_WAIT_MS));
      adoptClient(Promise.race([closed, waited]).then(openClient)).catch(() => undefined);
    },

    async sendDocument(input) {
      const tg = await client();
      const { InputMedia } = await mt();
      const { file, resume } = input;
      if (resume && file instanceof Blob && file.size > RESUMABLE_FROM) {
        const carriedOn = usableCheckpoint(resume.from, file.size) !== null;
        const startedAt = Date.now();
        try {
          const uploaded = await uploadBigFile(tg, { ...input, file, resume });
          const msg = await tg.sendMedia(
            input.chatId,
            InputMedia.document(uploaded, {
              fileName: input.fileName,
              fileMime: input.mime,
              caption: captionOf(input),
              ...(input.thumb ? { thumb: input.thumb } : {}),
            }),
            {
              ...(input.topicId ? { threadId: input.topicId } : {}),
              silent: true,
              ...(input.signal ? { abortSignal: input.signal } : {}),
            },
          );
          return toDocument(remember(msg), input.topicId) ?? fail("Upload did not return a file");
        } catch (error) {
          // Only an upload carried on from before, or one that took very long, can have lost its parts;
          // anything else is a real error.
          const old = carriedOn || Date.now() - startedAt > PARTS_MAY_GO_MS;
          if (old && isExpiredUpload(error)) throw new UploadExpiredError();
          throw error;
        }
      }
      const msg = await tg.sendMedia(
        input.chatId,
        InputMedia.document(input.file, {
          fileName: input.fileName,
          fileMime: input.mime,
          fileSize: input.fileSize,
          caption: captionOf(input),
          ...(input.thumb ? { thumb: input.thumb } : {}),
        }),
        {
          ...(input.topicId ? { threadId: input.topicId } : {}),
          ...(input.onProgress ? { progressCallback: input.onProgress } : {}),
          silent: true,
          ...(input.signal ? { abortSignal: input.signal } : {}),
        },
      );
      return toDocument(remember(msg), input.topicId) ?? fail("Upload did not return a file");
    },

    async sendDocumentTo(username, input) {
      const tg = await client();
      const { InputMedia } = await mt();
      const msg = await tg.sendMedia(
        username,
        InputMedia.document(input.file, {
          fileName: input.fileName,
          fileMime: input.mime,
          fileSize: input.fileSize,
          caption: captionOf(input),
        }),
        {
          ...(input.onProgress ? { progressCallback: input.onProgress } : {}),
          silent: true,
          ...(input.signal ? { abortSignal: input.signal } : {}),
        },
      );
      return toDocument(msg, null) ?? fail("Upload did not return a file");
    },

    async sendText(to, text) {
      const tg = await client();
      await tg.sendText(to, text);
    },

    async editCaption(chatId, messageId, caption) {
      const tg = await client();
      try {
        // On a message with a file, the text is its caption; the file itself stays as it is.
        remember(await tg.editMessage({ chatId, message: messageId, text: caption }));
      } catch (error) {
        const { tl } = await mt();
        // Already this caption (a rename that was half done): nothing to change.
        if (tl.RpcError.is(error, "MESSAGE_NOT_MODIFIED")) return;
        throw error;
      }
    },

    async deleteMessages(chatId, messageIds) {
      if (messageIds.length === 0) return;
      const tg = await client();
      for (let i = 0; i < messageIds.length; i += 100) {
        await tg.deleteMessagesById(chatId, messageIds.slice(i, i + 100));
      }
      for (const id of messageIds) messages.delete(messageKey(chatId, id));
    },

    async pin(chatId, messageId) {
      const tg = await client();
      await tg.pinMessage({ chatId, message: messageId, notify: false }).catch(() => undefined);
    },

    async copyMessages({ fromChatId, messageIds, toChatId, topicId }) {
      const tg = await client();
      const { tl } = await mt();
      try {
        const sent = await tg.forwardMessagesById({
          fromChatId,
          messages: messageIds,
          toChatId,
          ...(topicId ? { toThreadId: topicId } : {}),
          // A copy of our own, not a forward: no "Forwarded from", and its caption can be changed.
          noAuthor: true,
          silent: true,
        });
        return sent.map((m) => toDocument(remember(m), topicId));
      } catch (error) {
        if (tl.RpcError.is(error, "CHAT_FORWARDS_RESTRICTED")) throw new Error("forwards-restricted");
        throw error;
      }
    },

    async getDocuments(chatId, messageIds) {
      const tg = await client();
      const out: (TgDocument | null)[] = [];
      for (let i = 0; i < messageIds.length; i += 100) {
        const batch = await tg.getMessages(chatId, messageIds.slice(i, i + 100));
        for (const msg of batch) out.push(msg ? toDocument(remember(msg), null) : null);
      }
      return out;
    },

    async searchDocuments({ chatId, topicId, filter = "all", query = "", offsetId = 0, limit = 100 }) {
      const tg = await client();
      const { SearchFilters } = await mt();
      const filters: Record<MediaFilter, (typeof SearchFilters)[keyof typeof SearchFilters]> = {
        all: SearchFilters.Document,
        document: SearchFilters.Document,
        photoVideo: SearchFilters.PhotoAndVideo,
        audio: SearchFilters.Audio,
      };
      const page = await tg.searchMessages({
        chatId,
        query,
        filter: filters[filter],
        limit,
        ...(topicId ? { threadId: topicId } : {}),
        ...(offsetId ? { maxId: offsetId } : {}),
      });
      const items = page
        .map((m) => toDocument(remember(m), topicId ?? null))
        .filter((d): d is TgDocument => !!d);
      const last = page.at(-1);
      return { items, nextOffsetId: page.length < limit || !last ? null : last.id };
    },

    download(input) {
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let begun = false;
      const open = async () => {
        const tg = await client();
        const media = await documentOf(input.chatId, input.messageId);
        reader = tg
          .downloadAsStream(media, {
            ...(input.offset ? { offset: input.offset } : {}),
            ...(input.limit ? { limit: input.limit } : {}),
            ...(input.onProgress ? { progressCallback: input.onProgress } : {}),
            ...(input.signal ? { abortSignal: input.signal } : {}),
            // The biggest there is; see downloadChunk.
            partSize: DOWNLOAD_PART_KB,
            highWaterMark: 4 * 1024 * 1024,
          })
          .getReader();
        return reader;
      };
      return new ReadableStream<Uint8Array>({
        async start() {
          await open();
        },
        async pull(controller) {
          if (!reader) return;
          const { done, value } = await reader.read().catch(async (error: unknown) => {
            // The file's reference ran out: nothing has arrived yet, so start again with a new one.
            if (begun || !isStaleReference(error)) throw error;
            messages.delete(messageKey(input.chatId, input.messageId));
            return (await open()).read();
          });
          begun = true;
          if (done) controller.close();
          else controller.enqueue(value);
        },
        async cancel(reason) {
          await reader?.cancel(reason);
        },
      });
    },

    async downloadChunk({ chatId, messageId, offset, limit }) {
      const tg = await client();
      // Not over the one connection for questions. And whole, never cut smaller: Telegram answers a
      // burst of small questions (256 KB) with waits of up to 25 s, and gives 1 MB ones at full speed.
      const files = tg.withParams({ kind: "download" });
      return withFile(chatId, messageId, (media) =>
        files.downloadChunk({
          location: media,
          offset,
          limit,
          floodSleepThreshold: DOWNLOAD_WAIT_MS,
          // A file copied from someone else's chat can live in another data centre than this account.
          ...(media.dcId ? { dcId: media.dcId } : {}),
        }),
      );
    },

    async thumbnail(chatId, messageId, size = "m") {
      const tg = await client();
      return withFile(chatId, messageId, async (media) => {
        const thumb = media.getThumbnail(size) ?? media.getThumbnail("m") ?? media.getThumbnail("s");
        if (!thumb) return null;
        const data = await tg.downloadAsBuffer(thumb);
        return new Blob([new Uint8Array(data)], { type: "image/jpeg" });
      }).catch((error: unknown) => {
        // Only a file that really has none: a lost connection is an error, so it is asked for again.
        if (error instanceof NoFileError) return null;
        throw error;
      });
    },

    async listDialogs(limit = 200) {
      const tg = await client();
      const out: TgDialog[] = [];
      for await (const dialog of tg.iterDialogs({ limit, archived: "keep" })) {
        out.push(toDialog(dialog.peer, dialog.unreadCount, dialog.lastMessage?.date.getTime() ?? null));
      }
      return out;
    },
  };
}

// ── mapping ──────────────────────────────────────────────────────────────────

function fail(message: string): never {
  throw new Error(message);
}

function deviceModel(): string {
  const ua = navigator.userAgent;
  // How the desktop and the Android app call themselves.
  const browser = /Electron\/|ShindukAndroid\//.test(ua)
    ? "App"
    : /Edg\//.test(ua)
      ? "Edge"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "Web";
  return `Shinduk · ${browser} on ${os}`;
}

function toUser(user: User): TgUser {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    phone: user.phoneNumber,
    premium: user.isPremium,
  };
}

function toSentCode(
  phone: string,
  sent: { type: string; phoneCodeHash: string; length: number; timeout: number },
): SentCode {
  const kinds: Record<string, SentCodeKind> = { app: "app", sms: "sms", call: "call", email: "email" };
  return {
    phone,
    phoneCodeHash: sent.phoneCodeHash,
    kind: kinds[sent.type] ?? "other",
    length: sent.length || null,
    timeout: sent.timeout || null,
  };
}

/** A file, or a photo Telegram sent compressed (only in other chats: Shinduk sends files). */
function asDocument(msg: Message): RawDocument | Photo | null {
  const media = msg.media;
  if (!media) return null;
  if (media.type === "photo") return media;
  return "fileName" in media && "getThumbnail" in media ? (media as RawDocument) : null;
}

function toDocument(msg: Message, topicId: number | null): TgDocument | null {
  const media = asDocument(msg);
  if (!media) return null;
  return {
    chatId: msg.chat.id,
    messageId: msg.id,
    topicId,
    date: msg.date.getTime(),
    fileName: "fileName" in media ? media.fileName : null,
    mime: "mimeType" in media ? media.mimeType : "image/jpeg",
    size: media.fileSize ?? 0,
    caption: msg.text,
    hasThumb: media.thumbnails.length > 0,
  };
}

function toDialog(peer: Peer, unread: number, lastDate: number | null): TgDialog {
  if (peer.type === "user") {
    return {
      id: peer.id,
      title: peer.isSelf ? "Saved Messages" : [peer.firstName, peer.lastName].filter(Boolean).join(" "),
      kind: peer.isSelf ? "saved" : peer.isBot ? "bot" : "user",
      unread,
      lastDate,
    };
  }
  return {
    id: peer.id,
    title: peer.title,
    kind: peer.chatType === "channel" ? "channel" : "group",
    unread,
    lastDate,
  };
}
