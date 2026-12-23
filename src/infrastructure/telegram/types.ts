/**
 * The small Telegram surface Shinduk needs. Features depend on this interface
 * only (ADR 0007); `./gateway.ts` implements it with mtcute, tests use fakes.
 */

export interface TgUser {
  id: number;
  firstName: string;
  lastName: string | null;
  username: string | null;
  phone: string | null;
  premium: boolean;
}

export type SentCodeKind = "app" | "sms" | "call" | "email" | "other";

export interface SentCode {
  phone: string;
  phoneCodeHash: string;
  kind: SentCodeKind;
  /** Code length, when Telegram says. */
  length: number | null;
  /** Seconds until a re-send is allowed. */
  timeout: number | null;
}

export type AuthErrorCode =
  | "PHONE_INVALID"
  | "CODE_INVALID"
  | "CODE_EXPIRED"
  | "PASSWORD_NEEDED"
  | "PASSWORD_INVALID"
  | "FLOOD"
  | "BANNED"
  | "NETWORK"
  | "NOT_CONFIGURED"
  | "UNKNOWN";

export class TgAuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    readonly waitSeconds: number | null = null,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "TgAuthError";
  }
}

/** The parts of an unfinished upload are gone from Telegram: it has to start again. */
export class UploadExpiredError extends Error {
  constructor() {
    super("upload-expired");
    this.name = "UploadExpiredError";
  }
}

/** How far a big upload got: enough to carry on after a lost connection or a restart. */
export interface UploadCheckpoint {
  /** Telegram's 64-bit id for the unfinished file, as text. */
  fileId: string;
  partSize: number;
  /** Size of the file these parts belong to. */
  size: number;
  /** Every part before this one is on Telegram. */
  sentThrough: number;
  /** When the upload began: Telegram drops the parts after some hours. */
  at: number;
}

export interface TgTopic {
  id: number;
  title: string;
}

export interface TgDocument {
  chatId: number;
  messageId: number;
  topicId: number | null;
  date: number;
  fileName: string | null;
  mime: string;
  size: number;
  caption: string;
  hasThumb: boolean;
}

export interface TgDialog {
  id: number;
  title: string;
  kind: "user" | "bot" | "group" | "channel" | "saved";
  unread: number;
  lastDate: number | null;
}

export interface SendDocumentInput {
  chatId: number;
  topicId: number | null;
  /** Bytes for a small file already read: a Blob's bytes would be copied out of the page again. */
  file: Blob | Uint8Array | ReadableStream<Uint8Array>;
  fileName: string;
  fileSize: number;
  mime: string;
  /** A function is asked once the file's bytes are sent: by then their hash is known. */
  caption: string | (() => string);
  thumb?: Blob;
  /**
   * Lets a big file carry on where it was cut. `from` is the last checkpoint
   * kept; `save` gets a new one after every part. The caller must make sure the
   * file is the same one, byte for byte. `read` gets the bytes as they are sent.
   */
  resume?: {
    from: UploadCheckpoint | null;
    save: (checkpoint: UploadCheckpoint) => void;
    read?: ((start: number, bytes: Uint8Array) => void) | undefined;
  };
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
}

export interface DownloadInput {
  chatId: number;
  messageId: number;
  offset?: number;
  limit?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export type MediaFilter = "all" | "photoVideo" | "document" | "audio";

export interface TelegramGateway {
  readonly configured: boolean;
  readonly testMode: boolean;

  /** Drops a connection that no longer answers; the next call opens a new one. */
  reconnect(): void;

  /** The signed-in user, or null. Never throws for "not signed in". */
  currentUser(): Promise<TgUser | null>;
  sendCode(phone: string): Promise<SentCode>;
  resendCode(code: SentCode): Promise<SentCode>;
  signIn(code: SentCode, phoneCode: string): Promise<TgUser>;
  checkPassword(password: string): Promise<TgUser>;
  passwordHint(): Promise<string | null>;
  signInQr(params: {
    onUrl: (url: string, expires: Date) => void;
    /** Telegram on the phone accepted the code: sign-in is finishing. */
    onScanned?: () => void;
    /** Asked when the account has a two-step password; asked again after a wrong one. */
    password: () => Promise<string>;
    /** The password was wrong; `password` is called again next. */
    onPasswordInvalid?: () => void;
    signal: AbortSignal;
  }): Promise<TgUser>;
  /** Test servers only: signs in with a generated test number. */
  signInTest(): Promise<TgUser>;
  logOut(): Promise<void>;

  findChatByDescriptionMarker(title: string, marker: string): Promise<number | null>;
  createForumGroup(title: string, description: string): Promise<number>;
  /** A private group for a guest folder (docs/adr/0014), with `bot` (a username) as admin. Returns its Bot API chat id. */
  createGuestGroup(title: string, description: string, bot: string): Promise<number>;
  /** Deletes a group made by this account, for everyone. */
  deleteGroup(chatId: number): Promise<void>;
  createTopic(chatId: number, title: string, icon?: number): Promise<number>;
  listTopics(chatId: number): Promise<TgTopic[]>;
  /** Gives a forum topic a new title (the library group's folder topics). */
  renameTopic(chatId: number, topicId: number, title: string): Promise<void>;

  sendDocument(input: SendDocumentInput): Promise<TgDocument>;
  /** Sends a file to a bot or user by username (share pieces). */
  sendDocumentTo(username: string, input: Omit<SendDocumentInput, "chatId" | "topicId">): Promise<TgDocument>;
  /** Plain text message; `to` is a username, or "me" for Saved Messages. */
  sendText(to: string, text: string): Promise<void>;
  editCaption(chatId: number, messageId: number, caption: string): Promise<void>;
  deleteMessages(chatId: number, messageIds: number[]): Promise<void>;
  pin(chatId: number, messageId: number): Promise<void>;
  getDocuments(chatId: number, messageIds: number[]): Promise<(TgDocument | null)[]>;
  /**
   * Copies messages with their files into another chat, without sending the
   * bytes again. Throws "forwards-restricted" for a chat that forbids it.
   */
  copyMessages(params: {
    fromChatId: number;
    messageIds: number[];
    toChatId: number;
    topicId: number | null;
  }): Promise<(TgDocument | null)[]>;
  /** Newest first. `offsetId` = last message id of the previous page (0 for the first page). `chatId` may be a username. */
  searchDocuments(params: {
    chatId: number | string;
    topicId?: number;
    filter?: MediaFilter;
    query?: string;
    offsetId?: number;
    limit?: number;
  }): Promise<{ items: TgDocument[]; nextOffsetId: number | null }>;

  download(input: DownloadInput): ReadableStream<Uint8Array>;
  /** Exactly one aligned chunk (≤ 1 MiB, offset divisible by 4 KiB). */
  downloadChunk(
    input: Required<Pick<DownloadInput, "chatId" | "messageId" | "offset" | "limit">>,
  ): Promise<Uint8Array>;
  /** The document's thumbnail (≈320px), or null when it has none. Throws when Telegram can't be reached. */
  thumbnail(chatId: number, messageId: number, size?: "s" | "m"): Promise<Blob | null>;

  listDialogs(limit?: number): Promise<TgDialog[]>;
}
