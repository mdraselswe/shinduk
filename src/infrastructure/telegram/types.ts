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
  file: Blob | ReadableStream<Uint8Array>;
  fileName: string;
  fileSize: number;
  mime: string;
  caption: string;
  thumb?: Blob;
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
  /** Newest first. `offsetId` = last message id of the previous page (0 for the first page). */
  searchDocuments(params: {
    chatId: number;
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
  /** The document's thumbnail (≈320px), or null. */
  thumbnail(chatId: number, messageId: number, size?: "s" | "m"): Promise<Blob | null>;

  listDialogs(limit?: number): Promise<TgDialog[]>;
}
