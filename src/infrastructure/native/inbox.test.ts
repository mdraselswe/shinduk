import { afterEach, describe, expect, it, vi } from "vitest";

const FILE = { doc: "share-1-000", name: "a.pdf", dir: false, type: "application/pdf", size: 5, modified: 7 };

/** The phone's end, as Bridge.kt answers. */
async function phone(version: number) {
  const asked: { call: string; args: unknown }[] = [];
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(message: string) {
      const { id, call, args } = JSON.parse(message) as { id: number; call: string; args: unknown };
      asked.push({ call, args });
      const results: Record<string, unknown> = {
        hello: { version },
        inbox: [FILE],
        canScan: false,
        scan: true,
      };
      queueMicrotask(() => port.onmessage?.({ data: JSON.stringify({ id, result: results[call] ?? null }) }));
    },
  };
  vi.stubGlobal("window", { shindukAndroid: port });
  vi.resetModules();
  return {
    asked,
    inbox: await import("./inbox"),
    tell: (data: object) => port.onmessage?.({ data: JSON.stringify(data) }),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("the Android app's inbox", () => {
  it("opens a file under another name, and remembers enough to open it again", async () => {
    const { inbox } = await phone(6);
    const [first] = await inbox.inboxFiles();
    if (!first) throw new Error("no file");
    const file = inbox.openInbox({ ...first, name: "Deed.pdf" });
    expect([file.name, file.size, file.lastModified]).toEqual(["Deed.pdf", 5, 7]);
    expect(inbox.inboxOf(file)).toEqual({
      doc: "share-1-000",
      name: "Deed.pdf",
      type: "application/pdf",
      size: 5,
      modified: 7,
    });
    expect(inbox.inboxOf(new File(["x"], "x"))).toBeNull();
  });
  it("hears when something comes in, until it stops listening", async () => {
    const { inbox, tell } = await phone(6);
    const heard = vi.fn();
    const stop = inbox.onInbox(heard);
    tell({ event: "inbox" });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    tell({ event: "inbox" });
    expect(heard).toHaveBeenCalledTimes(1);
  });
  it("tells a phone without a scanner from an app that is too old", async () => {
    expect(await (await phone(6)).inbox.canScan()).toBe(false);
    const old = await phone(5);
    expect(await old.inbox.canScan()).toBeNull();
    expect(await old.inbox.inboxFiles()).toEqual([]);
    await old.inbox.dropInbox(["share-1-000"]);
    expect(old.asked.every((a) => a.call === "hello")).toBe(true);
  });
});
