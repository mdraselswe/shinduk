import { afterEach, describe, expect, it, vi } from "vitest";
import { closeOnTop } from "./back";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-has-selecting");
});

describe("the phone's back button", () => {
  it("goes back a page when nothing is open", () => {
    document.body.innerHTML = `<div role="dialog" data-closed></div>`;
    expect(closeOnTop()).toBeNull();
  });

  it("closes only the window on top", () => {
    document.body.innerHTML = `<div role="dialog" data-open id="photo"></div><div role="menu" data-open id="menu"></div>`;
    const photo = vi.fn();
    const menu = vi.fn();
    document.getElementById("photo")?.addEventListener("keydown", photo);
    document.getElementById("menu")?.addEventListener("keydown", menu);
    expect(closeOnTop()).toBe("closed");
    expect(menu).toHaveBeenCalledTimes(1);
    expect(menu.mock.calls[0]?.[0]).toMatchObject({ key: "Escape" });
    expect(photo).not.toHaveBeenCalled();
  });

  it("ends a selection", () => {
    document.documentElement.setAttribute("data-has-selecting", "");
    const key = vi.fn();
    window.addEventListener("keydown", key, { once: true });
    expect(closeOnTop()).toBe("closed");
    expect(key).toHaveBeenCalledTimes(1);
  });

  it("leaves the app from the lock screen", () => {
    document.body.innerHTML = `<div role="dialog" data-open></div><dialog open></dialog>`;
    expect(closeOnTop()).toBe("leave");
  });
});
