/**
 * The Android app's side of the conversation with the page (docs/adr/0012):
 * calls with an answer, file bytes as ArrayBuffers, and events. The other end
 * is android/app/src/main/java/com/shojashapta/shinduk/Bridge.kt, which
 * describes the messages. The app gives this object only to the Shinduk site.
 */
export interface AndroidPort {
  postMessage(message: string | ArrayBuffer): void;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null;
}

declare global {
  interface Window {
    shindukAndroid?: AndroidPort;
  }
}

/** A file or folder as Android lists it. `tree` is the folder the person chose, `doc` the thing inside it. */
export interface AndroidEntry {
  doc: string;
  name: string;
  dir: boolean;
  type: string;
  size: number;
  modified: number;
}
export interface AndroidPlace {
  tree: string;
  doc: string;
}
export interface AndroidMediaInfo {
  takenAt?: number;
  width?: number;
  height?: number;
  duration?: number;
  /** A small JPEG, base64. */
  thumb?: string;
  /** A JPEG as long as was asked with `light`, base64. Older apps never send it. */
  light?: string;
}

interface Calls {
  hello: [Record<string, never>, { version: number; unrestricted: boolean }];
  /**
   * What the notification says, and whether the app must stay awake for it.
   * `waits`: there is something to send, but not before there is Wi-Fi or a charger.
   */
  status: [
    {
      busy: boolean;
      waits: boolean;
      text: string;
      wifiOnly: boolean;
      chargingOnly: boolean;
      /** Since version 5. Bytes sent to Telegram since the page opened: a short backup that got on is no failure. */
      sent: number;
    },
    null,
  ];
  /**
   * The folders were looked through, as the "sync" event asked. `waiting`: files
   * and changes not sent yet. At 0 the app opens the page again only once
   * something in the folders changes.
   */
  synced: [{ waiting: number }, null];
  /** Asks the person to let Shinduk run in the background; answers whether it may. */
  unrestrict: [Record<string, never>, boolean];
  /** Since version 4. Can the phone ask for a finger or face? */
  biometry: [Record<string, never>, boolean];
  /** Since version 4. Asks for it; false when the person chose `cancel`. */
  askFinger: [{ title: string; cancel: string }, boolean];
  /** Since version 4. No picture of Shinduk in the list of open apps. */
  hide: [{ on: boolean }, null];
  /** Since version 4. Has Shinduk "All files access"? `settings`: Android has a switch for it (11 and later). */
  storage: [Record<string, never>, { allowed: boolean; settings: boolean }];
  /** Since version 4. Asks for it; answers whether it is on now. */
  allowStorage: [Record<string, never>, boolean];
  /** Since version 4. The usual folders of a phone that are there. */
  phoneFolders: [Record<string, never>, { key: string; tree: string; doc: string; name: string }[]];
  /** Since version 4. Remembers a ticked folder, also after a restart. */
  keepPhoneFolder: [{ tree: string }, AndroidPlace & { name: string }];
  /** Since version 6. Files other apps shared, and scans, that wait to be sent (inbox.ts). */
  inbox: [Record<string, never>, AndroidEntry[]];
  /** Since version 6. Lets go of them. */
  dropInbox: [{ docs: string[] }, null];
  /** Since version 6. Is there a document scanner on this phone? */
  canScan: [Record<string, never>, boolean];
  /** Since version 6. Opens it; true once a scan is in the inbox. */
  scan: [Record<string, never>, boolean];
  /** `change`: to put files in, not to back up; the right to it isn't kept. */
  pickFolder: [{ change: boolean }, (AndroidPlace & { name: string }) | null];
  /** Asks the person whether files in a folder may be changed for now. */
  allowChanges: [{ tree: string; delete: boolean }, boolean];
  /** Deletes a file for good, if it still has this size and date. */
  delete: [AndroidPlace & { size: number; modified: number }, null];
  makeFolder: [AndroidPlace & { name: string }, AndroidEntry];
  /**
   * A new file in a folder, written with `write` and finished with `saved`.
   * Until then its name ends in PART. `replaces`: an empty file that makes way for it.
   */
  create: [AndroidPlace & { name: string; replaces?: string }, number];
  forgetFolder: [{ tree: string }, null];
  allowed: [{ tree: string }, boolean];
  list: [AndroidPlace, AndroidEntry[]];
  stat: [AndroidPlace, AndroidEntry | null];
  hash: [AndroidPlace, string];
  info: [AndroidPlace & { kind: string; light: number }, AndroidMediaInfo];
  save: [{ name: string; type: string; share: boolean }, number];
  saved: [{ save: number; cancelled?: boolean }, string | null];
  share: [{ text: string; files: string[] }, null];
}

/**
 * `sync`: look through the folders now and say `synced`. `changed`: files on the
 * phone changed. `away`, `back`: the app left the screen, or is on it again.
 * `inbox`: another app shared files, or a scan is ready.
 */
export type AndroidEvent = "sync" | "changed" | "away" | "back" | "inbox";

/** Four bytes in front of file bytes say which call they belong to. */
const ID_BYTES = 4;

export class AndroidShell {
  private next = 1;
  private readonly waiting = new Map<
    number,
    { resolve: (value: never) => void; reject: (error: Error) => void }
  >();
  private readonly listeners = new Map<AndroidEvent, Set<() => void>>();

  constructor(private readonly port: AndroidPort) {
    port.onmessage = ({ data }) => this.receive(data);
  }

  call<K extends keyof Calls>(
    name: K,
    ...[args]: Calls[K][0] extends Record<string, never> ? [] : [Calls[K][0]]
  ): Promise<Calls[K][1]> {
    return this.ask((id) => this.port.postMessage(JSON.stringify({ id, call: name, args: args ?? {} })));
  }

  /** Bytes `start` to `start + length` of a file; fewer when it ends before that. */
  read(place: AndroidPlace, start: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    return this.ask((id) =>
      this.port.postMessage(
        JSON.stringify({ id, call: "read", args: { tree: place.tree, doc: place.doc, start, length } }),
      ),
    );
  }

  /** Adds bytes to a file opened with `save`. */
  write(save: number, bytes: Uint8Array): Promise<null> {
    const message = new Uint8Array(ID_BYTES * 2 + bytes.byteLength);
    message.set(bytes, ID_BYTES * 2);
    const head = new DataView(message.buffer);
    head.setInt32(ID_BYTES, save);
    return this.ask((id) => {
      head.setInt32(0, id);
      this.port.postMessage(message.buffer);
    });
  }

  on(event: AndroidEvent, listener: () => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set.add(listener));
    return () => set.delete(listener);
  }

  private ask<T>(send: (id: number) => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject });
      send(id);
    });
  }

  private settle(id: number) {
    const job = this.waiting.get(id);
    this.waiting.delete(id);
    return job;
  }

  private receive(data: string | ArrayBuffer) {
    if (typeof data !== "string") {
      this.settle(new DataView(data).getInt32(0))?.resolve(new Uint8Array(data, ID_BYTES) as never);
      return;
    }
    const message = JSON.parse(data) as {
      id?: number;
      result?: unknown;
      error?: string;
      event?: AndroidEvent;
    };
    if (message.event) {
      for (const listener of this.listeners.get(message.event) ?? []) listener();
      return;
    }
    if (message.id === undefined) return;
    const job = this.settle(message.id);
    if (message.error) job?.reject(new DOMException("The phone couldn't do that", message.error));
    else job?.resolve(message.result as never);
  }
}

let shell: AndroidShell | null = null;

/** The Android app around this page, if it runs in one. */
export function androidShell(): AndroidShell | null {
  if (typeof window === "undefined" || !window.shindukAndroid) return null;
  shell ??= new AndroidShell(window.shindukAndroid);
  return shell;
}
