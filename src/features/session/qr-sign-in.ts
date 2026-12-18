/**
 * The QR sign-in steps as the screen shows them. Telegram reports a scan at
 * once (updateLoginToken); what follows (a data-centre switch, importing the
 * token, a two-step password, opening the library) can take a few seconds, so
 * every step after the scan has its own text and a stall limit.
 */

export type QrStage =
  | { kind: "connecting" }
  | { kind: "code"; url: string }
  | { kind: "scanned" }
  | { kind: "password"; wrong: boolean }
  | { kind: "checking" }
  | { kind: "done" }
  | { kind: "failed"; message: string };

export type QrEvent =
  | { type: "url"; url: string }
  | { type: "scanned" }
  | { type: "password" }
  | { type: "passwordSent" }
  | { type: "passwordWrong" }
  | { type: "done" }
  | { type: "failed"; message: string }
  | { type: "restart" };

export const QR_START: QrStage = { kind: "connecting" };

export function qrReducer(stage: QrStage, event: QrEvent): QrStage {
  // A finished or failed attempt only moves on by starting over.
  if ((stage.kind === "done" || stage.kind === "failed") && event.type !== "restart") return stage;
  switch (event.type) {
    case "url":
      // A new code after a scan means the sign-in fell through (slow network): scan again.
      return stage.kind === "code" && stage.url === event.url ? stage : { kind: "code", url: event.url };
    case "scanned":
      return { kind: "scanned" };
    case "password":
      // Asked again right after a wrong one: keep saying it was wrong.
      return { kind: "password", wrong: stage.kind === "password" && stage.wrong };
    case "passwordWrong":
      return { kind: "password", wrong: true };
    case "passwordSent":
      return { kind: "checking" };
    case "done":
      return { kind: "done" };
    case "failed":
      return { kind: "failed", message: event.message };
    case "restart":
      return QR_START;
  }
}

/** How long a step may take before the screen says it is slow and offers to start over. */
export function stallAfter(stage: QrStage): number | null {
  switch (stage.kind) {
    case "connecting":
      return 20_000;
    case "scanned":
    case "checking":
      return 30_000;
    default:
      // Waiting for a scan or a password is up to the person; codes renew on their own.
      return null;
  }
}

export type QrStepState = "done" | "active" | "todo";

/** The three steps shown after a scan: scanned, signing in, opening the library. */
export function qrSteps(stage: QrStage): [QrStepState, QrStepState, QrStepState] {
  switch (stage.kind) {
    case "scanned":
    case "checking":
    case "password":
      return ["done", "active", "todo"];
    case "done":
      return ["done", "done", "active"];
    default:
      return ["todo", "todo", "todo"];
  }
}
