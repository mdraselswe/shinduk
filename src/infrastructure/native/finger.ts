import { fromBase64Url, toBase64Url } from "@/lib/crypto";
import { androidShell } from "./android";

/**
 * "Is the owner here?" by finger, face or the computer's own sign-in. The
 * Android app asks with the phone's window. Browsers ask through a passkey that
 * never leaves the device; its signature isn't checked, since nothing is sent
 * anywhere: that the device said yes is the answer.
 */

/** The first version of the Android app that has a lock. */
const ANDROID_SINCE = 4;
/** Stands for the phone's own fingers, which need no key here. */
const PHONE = "phone";

export interface FingerWords {
  title: string;
  cancel: string;
}

const androidCanLock = async () => {
  const android = androidShell();
  return android && (await android.call("hello")).version >= ANDROID_SINCE ? android : null;
};

export async function fingerSupported(): Promise<boolean> {
  try {
    if (androidShell()) return (await (await androidCanLock())?.call("biometry")) ?? false;
    if (typeof PublicKeyCredential === "undefined") return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Asks for the finger once and gives what `askFinger` needs later; null when the person said no. */
export async function enrolFinger(words: FingerWords): Promise<string | null> {
  const android = androidShell();
  if (android) return (await android.call("askFinger", words)) ? PHONE : null;
  try {
    const made = await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Shinduk" },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "Shinduk", displayName: "Shinduk" },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "discouraged",
        },
      },
    });
    return made instanceof PublicKeyCredential ? toBase64Url(new Uint8Array(made.rawId)) : null;
  } catch {
    return null;
  }
}

export async function askFinger(finger: string, words: FingerWords): Promise<boolean> {
  const android = androidShell();
  if (android) return finger === PHONE && (await android.call("askFinger", words).catch(() => false));
  try {
    const found = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: fromBase64Url(finger), transports: ["internal"] }],
        userVerification: "required",
      },
    });
    return found !== null;
  } catch {
    return false;
  }
}

/** A locked Shinduk shows no picture of itself in the phone's list of open apps. */
export function hideInRecents(hide: boolean): void {
  void androidCanLock()
    .then((android) => android?.call("hide", { on: hide }))
    .catch(() => undefined);
}
