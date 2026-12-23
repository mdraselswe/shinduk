import { publicEnv } from "@/config/env";
import { createGateway } from "./gateway";
import type { TelegramGateway } from "./types";

export type * from "./types";
export { checkpointLapsed, RESUMABLE_FROM } from "./resumable-upload";
export { TgAuthError, UploadExpiredError } from "./types";

let gateway: TelegramGateway | null = null;

/** The app's single Telegram connection (browser only). */
export function telegram(): TelegramGateway {
  if (typeof window === "undefined") throw new Error("Telegram is only available in the browser");
  const testMode = publicEnv.NEXT_PUBLIC_TELEGRAM_TEST_MODE === "1";
  gateway ??= createGateway({
    apiId: publicEnv.NEXT_PUBLIC_TELEGRAM_API_ID,
    apiHash: publicEnv.NEXT_PUBLIC_TELEGRAM_API_HASH,
    testMode,
    storageName: testMode ? "shinduk-session-test" : "shinduk-session",
    appVersion: "0.1.0",
  });
  return gateway;
}

/** Lets tests and the dev page swap in a fake. */
export function setTelegramForTests(fake: TelegramGateway | null): void {
  gateway = fake;
}

export const SESSION_DATABASES = ["shinduk-session", "shinduk-session-test"] as const;
