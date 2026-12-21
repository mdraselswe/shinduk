// @vitest-environment node
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { BaseTelegramClient, MemoryStorage, WebCryptoProvider, WebPlatform } from "@mtcute/web";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onlyWhenBack } from "./network-events";

type Options = ConstructorParameters<typeof BaseTelegramClient>[0];
type Transport = NonNullable<Options["transport"]>;

/** Node can't fetch mtcute's crypto by URL as a browser does. */
const cryptoModule = () => {
  const web = realpathSync(createRequire(import.meta.url).resolve("@mtcute/web"));
  return new WebAssembly.Module(readFileSync(createRequire(web).resolve("@mtcute/wasm/mtcute.wasm")));
};

const REST_MS = 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  vi.unstubAllGlobals();
});

/** The real mtcute on a wire that never answers: counts the connections it opens. */
async function start(platform: WebPlatform) {
  let opened = 0;
  let tell: (connected: boolean) => void = () => undefined;
  // The browser's own online / offline events, by hand.
  const own = { onNetworkChanged: (fn: typeof tell) => ((tell = fn), () => undefined) };
  Object.assign(platform, own, { isOnline: () => true, beforeExit: () => () => undefined });
  return {
    platform,
    opened: () => opened,
    tell: (connected: boolean) => tell(connected),
    transport: {
      connect: () => {
        opened += 1;
        let end: (error: Error) => void = () => undefined;
        const ended = new Promise<never>((_, reject) => (end = reject));
        ended.catch(() => undefined);
        return Promise.resolve({
          read: () => ended,
          write: () => Promise.resolve(),
          close: () => end(new Error("closed")),
        });
      },
      packetCodec: () => ({
        tag: () => null,
        encode: () => undefined,
        decode: () => null,
        reset: () => undefined,
      }),
    } as unknown as Transport,
  };
}

/** Rests, loses the internet, gets it back, uploads: is a connection opened for it? */
async function uploadAfterOutage(wrap: (platform: WebPlatform) => WebPlatform) {
  const wire = await start(new WebPlatform());
  const storage = new MemoryStorage();
  const client = new BaseTelegramClient({
    apiId: 1,
    apiHash: "x",
    storage,
    platform: wrap(wire.platform),
    transport: wire.transport,
    crypto: new WebCryptoProvider({ wasmInput: cryptoModule() as never }),
    disableUpdates: true,
    logLevel: 0,
    network: { inactivityTimeout: REST_MS },
  } as Options);
  stop = () => client.destroy();
  await client.prepare();
  for (const dc of [1, 2, 3, 4, 5]) await storage.authKeys.set(dc, new Uint8Array(256).fill(7));
  await client.connect();
  await wait(REST_MS);

  wire.tell(false);
  await wait(REST_MS);
  wire.tell(true);
  await wait(REST_MS);
  const before = wire.opened();
  client.call({ _: "help.getConfig" }, { kind: "upload" }).catch(() => undefined);
  await wait(REST_MS * 3);
  return wire.opened() - before;
}

describe("onlyWhenBack", () => {
  it("lets uploads connect again after the internet was gone", async () => {
    expect(await uploadAfterOutage(onlyWhenBack)).toBeGreaterThan(0);
  });

  // The fault itself. When this fails, mtcute has mended it and onlyWhenBack can go.
  it("is still needed: mtcute alone never opens the upload connection again", async () => {
    expect(await uploadAfterOutage((platform) => platform)).toBe(0);
  });
});
