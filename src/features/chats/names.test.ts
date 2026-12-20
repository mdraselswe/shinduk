import { describe, expect, it } from "vitest";
import { chatFileName, chatFolder, copyMark } from "./names";

describe("files from chats", () => {
  it("names compressed photos by when they were sent", () => {
    const date = Date.UTC(2026, 0, 2, 3, 4, 5);
    expect(chatFileName({ fileName: null, mime: "image/jpeg", date })).toBe("photo_2026-01-02_03-04-05.jpg");
    expect(chatFileName({ fileName: null, mime: "video/mp4", date })).toBe("video_2026-01-02_03-04-05.mp4");
    expect(chatFileName({ fileName: "a/b.pdf", mime: "application/pdf", date })).toBe("a_b.pdf");
  });

  it("makes a folder of the chat's name", () => {
    expect(chatFolder("  Family / Trip  ")).toBe("Family Trip");
    expect(chatFolder("")).toBe("Chat");
  });

  it("marks where a copy came from", () => {
    expect(copyMark({ chatId: -1001, messageId: 7 })).toBe("tg:-1001:7");
  });
});
