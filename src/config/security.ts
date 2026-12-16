/**
 * HTTP security headers for every response. Server mode sends them from
 * next.config.ts; static mode writes them into the host config (`pnpm mode`):
 * public/_headers (Cloudflare, Netlify) or vercel.json.
 *
 * Content-Security-Policy: Shinduk is a static export, so scripts/csp.ts
 * writes a per-page <meta> policy with the hashes of that page's inline
 * scripts (contentSecurityPolicy below). See docs/adr/0007.
 */
export const SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

/** Telegram's browser endpoints (MTProto over WebSocket, plus the HTTPS fallback). */
export const TELEGRAM_ORIGINS = ["wss://*.web.telegram.org", "https://*.web.telegram.org"] as const;

/**
 * The page policy. No third-party scripts, styles or frames; network access
 * only to this site, Telegram and the share relay.
 */
export function contentSecurityPolicy(options: {
  scriptHashes: readonly string[];
  relayOrigin?: string | null;
}): string {
  const connect = ["'self'", ...TELEGRAM_ORIGINS, ...(options.relayOrigin ? [options.relayOrigin] : [])];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'wasm-unsafe-eval'", ...options.scriptHashes.map((h) => `'sha256-${h}'`)],
    // Next.js and Base UI set inline styles (positions, CSS variables).
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "blob:", "data:"],
    "media-src": ["'self'", "blob:"],
    "font-src": ["'self'"],
    "connect-src": connect,
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "frame-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}
