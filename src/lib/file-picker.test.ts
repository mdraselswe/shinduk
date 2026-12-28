import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PICK_MS, openFilePicker } from "./file-picker";

const picker = () => Object.assign(new EventTarget(), { click: vi.fn() }) as unknown as HTMLInputElement;

describe("openFilePicker", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("says so when an iPhone drops a pick it was getting ready", () => {
    const input = picker();
    const empty = vi.fn();
    const cancel = vi.fn();
    openFilePicker(input, { empty, cancel }, true);
    expect(input.click).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(EMPTY_PICK_MS);
    input.dispatchEvent(new Event("cancel"));
    expect(empty).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("stays quiet when the picker is closed soon, or on other devices", () => {
    const empty = vi.fn();
    const quick = picker();
    openFilePicker(quick, { empty }, true);
    vi.advanceTimersByTime(EMPTY_PICK_MS - 1);
    quick.dispatchEvent(new Event("cancel"));
    const elsewhere = picker();
    openFilePicker(elsewhere, { empty }, false);
    vi.advanceTimersByTime(EMPTY_PICK_MS);
    elsewhere.dispatchEvent(new Event("cancel"));
    expect(empty).not.toHaveBeenCalled();
  });

  it("counts from the last time it was opened, after files came the time before", () => {
    const input = picker();
    const empty = vi.fn();
    openFilePicker(input, { empty }, true);
    input.dispatchEvent(new Event("change"));
    vi.advanceTimersByTime(EMPTY_PICK_MS);
    openFilePicker(input, { empty }, true);
    input.dispatchEvent(new Event("cancel"));
    expect(empty).not.toHaveBeenCalled();
  });
});
