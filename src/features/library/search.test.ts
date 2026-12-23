import { describe, expect, it } from "vitest";
import { matchesWords, searchWords } from "./search";

const found = (text: string, query: string) => matchesWords(text, searchWords(query));

describe("search", () => {
  it("finds every word in any order, whatever the capitals", () => {
    expect(found("2024/Cox's Bazar/IMG_1.jpg", "cox 2024")).toBe(true);
    expect(found("2024/Cox's Bazar/IMG_1.jpg", "cox 2023")).toBe(false);
    expect(found("anything", "  ")).toBe(true);
  });

  it("takes both spellings of ড়, ঢ় and য়", () => {
    expect(found("ঈদ/বা\u09DCি.jpg", "বা\u09A1\u09BCি")).toBe(true);
    expect(found("বিদা\u09AF\u09BC", "বিদা\u09DF")).toBe(true);
    expect(found("আষা\u09A2\u09BC", "আষা\u09DD")).toBe(true);
  });

  it("ignores invisible joiners", () => {
    expect(found("র\u200D্যাব", "র্যাব")).toBe(true);
  });
});
