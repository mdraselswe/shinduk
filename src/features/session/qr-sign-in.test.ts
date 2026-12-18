import { describe, expect, it } from "vitest";
import { QR_START, qrReducer, qrSteps, stallAfter, type QrEvent, type QrStage } from "./qr-sign-in";

const run = (...events: QrEvent[]): QrStage => events.reduce(qrReducer, QR_START);

describe("qrReducer", () => {
  it("shows the code, then the scan", () => {
    expect(run({ type: "url", url: "tg://a" })).toEqual({ kind: "code", url: "tg://a" });
    expect(run({ type: "url", url: "tg://a" }, { type: "scanned" })).toEqual({ kind: "scanned" });
  });

  it("keeps the same stage object for the same code", () => {
    const shown = run({ type: "url", url: "tg://a" });
    expect(qrReducer(shown, { type: "url", url: "tg://a" })).toBe(shown);
  });

  it("goes back to a code when Telegram sends a new one after a scan", () => {
    expect(run({ type: "url", url: "tg://a" }, { type: "scanned" }, { type: "url", url: "tg://b" })).toEqual({
      kind: "code",
      url: "tg://b",
    });
  });

  it("asks for the password, checks it, and keeps the wrong flag when asked again", () => {
    const asked = run({ type: "scanned" }, { type: "password" });
    expect(asked).toEqual({ kind: "password", wrong: false });
    const checking = qrReducer(asked, { type: "passwordSent" });
    expect(checking).toEqual({ kind: "checking" });
    const wrong = qrReducer(qrReducer(checking, { type: "passwordWrong" }), { type: "password" });
    expect(wrong).toEqual({ kind: "password", wrong: true });
  });

  it("stays done or failed until restarted", () => {
    expect(run({ type: "done" }, { type: "url", url: "tg://a" })).toEqual({ kind: "done" });
    const failed = run({ type: "failed", message: "x" }, { type: "scanned" });
    expect(failed).toEqual({ kind: "failed", message: "x" });
    expect(qrReducer(failed, { type: "restart" })).toEqual(QR_START);
  });
});

describe("stallAfter", () => {
  it("limits the steps that wait on Telegram, not the ones that wait on the person", () => {
    expect(stallAfter({ kind: "connecting" })).toBeGreaterThan(0);
    expect(stallAfter({ kind: "scanned" })).toBeGreaterThan(0);
    expect(stallAfter({ kind: "checking" })).toBeGreaterThan(0);
    expect(stallAfter({ kind: "code", url: "tg://a" })).toBeNull();
    expect(stallAfter({ kind: "password", wrong: false })).toBeNull();
    expect(stallAfter({ kind: "failed", message: "x" })).toBeNull();
  });
});

describe("qrSteps", () => {
  it("marks progress after the scan", () => {
    expect(qrSteps({ kind: "code", url: "tg://a" })).toEqual(["todo", "todo", "todo"]);
    expect(qrSteps({ kind: "scanned" })).toEqual(["done", "active", "todo"]);
    expect(qrSteps({ kind: "done" })).toEqual(["done", "done", "active"]);
  });
});
