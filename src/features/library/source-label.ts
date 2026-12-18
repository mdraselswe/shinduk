import { CATALOGUE } from "@/i18n/messages";
import type { Source } from "./types";

/** The name each kind of source gets when it is made, in whatever language the app had then. */
const DEFAULTS = { device: "upload.source.phone", vault: "upload.source.vault" } as const;
type DefaultKey = (typeof DEFAULTS)[keyof typeof DEFAULTS];

/**
 * A source's name to show. A phone or vault source still called by its
 * first name (in any language) is shown in today's language; a name the
 * person gave it is shown as it is.
 */
export function sourceLabel(source: Pick<Source, "kind" | "label">, t: (key: DefaultKey) => string): string {
  const key = source.kind === "device" || source.kind === "vault" ? DEFAULTS[source.kind] : null;
  if (!key) return source.label;
  return Object.values(CATALOGUE).some((m) => m[key] === source.label) ? t(key) : source.label;
}
