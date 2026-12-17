import { publicEnv } from "@/config/env";

/** The owner's calls to the relay's invite API. Every call needs the relay's ADMIN_TOKEN. */

export interface InviteMember {
  id: number;
  /** As the member's app reported it; null for people who joined before names were kept. */
  name: string | null;
  username: string | null;
  joinedAt: number | null;
}

export interface InviteInfo {
  code: string;
  maxUses: number;
  uses: number;
  note: string | null;
  createdAt: number;
  members: InviteMember[];
}

export class InviteApiError extends Error {
  constructor(readonly reason: "forbidden" | "not_found" | "network" | "server") {
    super(reason);
    this.name = "InviteApiError";
  }
}

async function call<T>(key: string, path: string, init: RequestInit = {}): Promise<T> {
  const base = publicEnv.NEXT_PUBLIC_RELAY_URL?.replace(/\/$/, "");
  if (!base) throw new InviteApiError("network");
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new InviteApiError("network");
  }
  if (res.status === 403) throw new InviteApiError("forbidden");
  if (res.status === 404) throw new InviteApiError("not_found");
  if (!res.ok) throw new InviteApiError("server");
  return (await res.json()) as T;
}

export async function listInvites(key: string): Promise<InviteInfo[]> {
  const { invites } = await call<{ invites: (Omit<InviteInfo, "members"> & { members?: InviteMember[] })[] }>(
    key,
    "/api/invites",
  );
  return invites.map((invite) => ({ ...invite, members: invite.members ?? [] }));
}

export async function createInvites(
  key: string,
  options: { count: number; maxUses: number; note?: string },
): Promise<string[]> {
  const body = JSON.stringify({ ...options, note: options.note?.trim() || undefined });
  return (await call<{ codes: string[] }>(key, "/api/invites", { method: "POST", body })).codes;
}

export async function revokeInvite(key: string, code: string): Promise<void> {
  await call(key, `/api/invites/${encodeURIComponent(code)}`, { method: "DELETE" });
}

export async function updateInviteNote(key: string, code: string, note: string): Promise<void> {
  await call(key, `/api/invites/${encodeURIComponent(code)}`, {
    method: "PATCH",
    body: JSON.stringify({ note: note.trim() }),
  });
}

/** "unused" | "partly" (some seats left) | "full" */
export function inviteStatus(invite: Pick<InviteInfo, "uses" | "maxUses">): "unused" | "partly" | "full" {
  if (invite.uses <= 0) return "unused";
  return invite.uses >= invite.maxUses ? "full" : "partly";
}

/** Where a friend signs in: the app on this site. */
export function appUrl(): string {
  const base = publicEnv.NEXT_PUBLIC_SITE_URL ?? (typeof location === "undefined" ? "" : location.origin);
  return `${base.replace(/\/$/, "")}/app/`;
}

export function isOwner(userId: number | null | undefined): boolean {
  const owner = publicEnv.NEXT_PUBLIC_OWNER_TELEGRAM_ID;
  return owner !== undefined && userId === owner;
}
