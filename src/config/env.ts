import { z } from "zod";
import { RENDER_MODES } from "./schema.ts";

/**
 * The only place that reads process.env (ESLint enforces this).
 * Every variable is listed in .env.example. Add server-only secrets to
 * `serverSchema` and import `serverEnv` only from server code.
 *
 * NEXT_PUBLIC_* values are inlined into the browser bundle at build time, so
 * they must be read with a literal `process.env.NEXT_PUBLIC_X`.
 */
const publicSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url().optional(),
  /**
   * Telegram app credentials from my.telegram.org. Every Telegram client ships
   * these inside the app (they identify the app, not a user), so they are public.
   */
  NEXT_PUBLIC_TELEGRAM_API_ID: z.coerce.number().int().positive().optional(),
  NEXT_PUBLIC_TELEGRAM_API_HASH: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .optional(),
  /** "1" connects to Telegram's test servers (development and e2e tests). */
  NEXT_PUBLIC_TELEGRAM_TEST_MODE: z.enum(["0", "1"]).default("0"),
  /** Share/invite relay (Cloudflare Worker), without a trailing slash. */
  NEXT_PUBLIC_RELAY_URL: z.url().optional(),
  /** Username of the share bot, without "@". */
  NEXT_PUBLIC_SHARE_BOT: z
    .string()
    .regex(/^[A-Za-z0-9_]{5,32}$/)
    .default("shinduk_cloud_bot"),
  /**
   * Telegram user id of the owner: only that account sees "Invite friends" in
   * Settings. Not a secret (making codes still needs the relay's ADMIN_TOKEN).
   */
  NEXT_PUBLIC_OWNER_TELEGRAM_ID: z.coerce.number().int().positive().optional(),
});

const buildSchema = z.object({
  RENDER_MODE: z.enum(RENDER_MODES).optional(),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

const serverSchema = z.object({
  // EXAMPLE_API_KEY: z.string().min(1),
});

export const publicEnv = publicSchema.parse({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || undefined,
  NEXT_PUBLIC_TELEGRAM_API_ID: process.env.NEXT_PUBLIC_TELEGRAM_API_ID || undefined,
  NEXT_PUBLIC_TELEGRAM_API_HASH: process.env.NEXT_PUBLIC_TELEGRAM_API_HASH || undefined,
  NEXT_PUBLIC_TELEGRAM_TEST_MODE: process.env.NEXT_PUBLIC_TELEGRAM_TEST_MODE || undefined,
  NEXT_PUBLIC_RELAY_URL: process.env.NEXT_PUBLIC_RELAY_URL || undefined,
  NEXT_PUBLIC_SHARE_BOT: process.env.NEXT_PUBLIC_SHARE_BOT || undefined,
  NEXT_PUBLIC_OWNER_TELEGRAM_ID: process.env.NEXT_PUBLIC_OWNER_TELEGRAM_ID || undefined,
});

export const buildEnv = buildSchema.parse({
  RENDER_MODE: process.env.RENDER_MODE || undefined,
  NODE_ENV: process.env.NODE_ENV,
});

/** Server-only values. Never import this from a client component. */
export const serverEnv = () => serverSchema.parse(process.env);
