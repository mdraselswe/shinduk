// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decryptJson, encryptJson } from "@/lib/crypto";
import {
  changePassword,
  createVaultKeys,
  passwordStrength,
  rotateRecovery,
  unlockWithPassword,
  unlockWithRecovery,
} from "./vault-keys";

const FAST = 1000;

describe("vault keys", () => {
  it("unlocks with the password and with the recovery code", async () => {
    const vault = await createVaultKeys("correct horse battery", FAST);
    const secret = await encryptJson({ hello: "vault" }, vault.key);

    const byPassword = await unlockWithPassword(vault.keys, "correct horse battery");
    expect(await decryptJson(secret, byPassword)).toEqual({ hello: "vault" });

    const byRecovery = await unlockWithRecovery(vault.keys, vault.recoveryCode.toLowerCase());
    expect(await decryptJson(secret, byRecovery)).toEqual({ hello: "vault" });
    expect(vault.recoveryCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){7}$/);
  });

  it("rejects a wrong password or recovery code", async () => {
    const vault = await createVaultKeys("correct horse battery", FAST);
    await expect(unlockWithPassword(vault.keys, "wrong horse battery")).rejects.toThrow("wrong-password");
    await expect(unlockWithRecovery(vault.keys, "0000-0000-0000-0000-0000-0000-0000-0000")).rejects.toThrow(
      "wrong-recovery",
    );
    await expect(unlockWithRecovery(vault.keys, "short")).rejects.toThrow("wrong-recovery");
  });

  it("changes the password and rotates the recovery key", async () => {
    const vault = await createVaultKeys("first password", FAST);
    const changed = await changePassword(vault.keys, vault.key, "second password");
    await expect(unlockWithPassword(changed, "first password")).rejects.toThrow();
    await expect(unlockWithPassword(changed, "second password")).resolves.toBeDefined();
    await expect(unlockWithRecovery(changed, vault.recoveryCode)).resolves.toBeDefined();

    // Stamped, so other devices take the newer one.
    expect(changed.passwordAt).toBeGreaterThan(0);
    const again = await changePassword(changed, vault.key, "third password");
    expect(again.passwordAt).toBeGreaterThan(changed.passwordAt ?? 0);

    const rotated = await rotateRecovery(changed, vault.key);
    expect(rotated.keys).toMatchObject({ passwordAt: changed.passwordAt, byPassword: changed.byPassword });
    expect(rotated.keys.recoveryAt).toBeGreaterThan(0);
    await expect(unlockWithRecovery(rotated.keys, vault.recoveryCode)).rejects.toThrow();
    await expect(unlockWithRecovery(rotated.keys, rotated.recoveryCode)).resolves.toBeDefined();
  });

  it("refuses short passwords and rates strength", async () => {
    await expect(createVaultKeys("short", FAST)).rejects.toThrow("password-short");
    expect(passwordStrength("short")).toBe(0);
    expect(passwordStrength("aaaaaaaaaaaa")).toBe(0);
    expect(passwordStrength("simplepassword")).toBeGreaterThanOrEqual(1);
    expect(passwordStrength("A much Longer passphrase 9!")).toBe(4);
  });
});
