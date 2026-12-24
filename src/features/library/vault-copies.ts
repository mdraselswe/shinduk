import { telegram } from "@/infrastructure/telegram";
import { getMeta, META, setMeta } from "./db";
import { ensureNamedTopic, requireLibraryChat, syncFromOtherDevices, vaultTopics } from "./library-service";
import { mergeVaults } from "./merge";
import type { VaultKeys } from "./types";

/**
 * The vault's keys, wrapped by its password and its recovery key, in a second
 * place (docs/adr/0008): the Vault topic itself. Without them no vault file
 * opens again, and the index backups may be gone when the library is rebuilt
 * from captions. Nothing new is given away: the same wrapped keys are in the
 * index backup of the same group.
 */

const KEYS_TAG = "#shinduk-vault-keys";
const FILE_NAME = /^shinduk-vault-keys-.+\.json$/;

interface KeysFile {
  format: "shinduk-vault-keys";
  vaults: VaultKeys[];
}

/** Every vault this library knows: the one in use, then any made apart from it on another device. */
export async function allVaultKeys(): Promise<VaultKeys[]> {
  const main = await getMeta<VaultKeys>(META.vaultKeys);
  return main ? [main, ...((await getMeta<VaultKeys[]>(META.otherVaults)) ?? [])] : [];
}

export async function storeVaultKeys(vaults: readonly VaultKeys[]): Promise<void> {
  const [main, ...others] = vaults;
  if (!main) return;
  await setMeta(META.vaultKeys, main);
  await setMeta(META.otherVaults, others);
}

/** Adds keys found elsewhere: new vaults, newer passwords. Returns whether anything changed. */
export async function takeVaultKeys(found: readonly VaultKeys[]): Promise<boolean> {
  const next = mergeVaults(await allVaultKeys(), found);
  if (next) await storeVaultKeys(next);
  return next !== null;
}

/** Tells one state of the keys from another. */
const markOf = (vaults: readonly VaultKeys[]) =>
  vaults
    .map((k) => [k.salt, k.passwordAt ?? 0, k.recoveryAt ?? 0].join(":"))
    .sort()
    .join("|");

/** Puts the keys as they are now in the Vault topic, once, in place of this device's earlier ones. */
export async function saveVaultKeys(): Promise<void> {
  const vaults = await allVaultKeys();
  if (!vaults.length) return;
  const mark = markOf(vaults);
  const sent = await getMeta<{ mark: string; messageId: number }>(META.vaultKeysSent);
  if (sent?.mark === mark) return;
  const chatId = await requireLibraryChat();
  const topicId = await ensureNamedTopic("vault");
  const file = new Blob([JSON.stringify({ format: "shinduk-vault-keys", vaults } satisfies KeysFile)], {
    type: "application/json",
  });
  const doc = await telegram().sendDocument({
    chatId,
    topicId,
    file,
    fileName: `shinduk-vault-keys-${String(Date.now())}.json`,
    fileSize: file.size,
    mime: "application/json",
    caption: `🔐 Shinduk vault keys, locked with your vault password\n${KEYS_TAG}\nKeep this message: without it your vault may never open again.`,
  });
  await setMeta(META.vaultKeysSent, { mark, messageId: doc.messageId });
  if (sent)
    await telegram()
      .deleteMessages(chatId, [sent.messageId])
      .catch(() => undefined);
}

/** The keys every device left in the Vault topic. Throws when Telegram can't be asked. */
export async function readVaultKeys(chatId: number, topicId: number): Promise<VaultKeys[]> {
  const { items } = await telegram().searchDocuments({ chatId, topicId, query: KEYS_TAG, limit: 30 });
  let vaults: VaultKeys[] = [];
  for (const doc of items) {
    if (!FILE_NAME.test(doc.fileName ?? "")) continue;
    const text = await new Response(telegram().download({ chatId, messageId: doc.messageId })).text();
    vaults = mergeVaults(vaults, vaultsIn(text)) ?? vaults;
  }
  return vaults;
}

function vaultsIn(text: string): VaultKeys[] {
  try {
    const file = JSON.parse(text) as Partial<KeysFile>;
    return file.format === "shinduk-vault-keys" && Array.isArray(file.vaults) ? file.vaults : [];
  } catch {
    return [];
  }
}

/**
 * Looks everywhere for a vault made on another device. Throws when it can't
 * look: a second vault, made because the first wasn't seen, would split the
 * person's files between two passwords.
 */
export async function lookForVault(): Promise<void> {
  await syncFromOtherDevices();
  const chatId = await requireLibraryChat();
  for (const topicId of await vaultTopics(chatId)) await takeVaultKeys(await readVaultKeys(chatId, topicId));
}
