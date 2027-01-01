import { describe, expect, it } from "vitest";
import { MAX_TEXT, readingSize, tidyText } from "./text";

describe("tidyText", () => {
  it("keeps the lines with words and drops stray marks", () => {
    expect(tidyText("  জমির   দলিল \n\n — | . \nTotal:  ৳ 1,200\n")).toBe("জমির দলিল\nTotal: ৳ 1,200");
    expect(tidyText(" \n-- ")).toBe("");
  });
  it("cuts a very long text", () => {
    expect(tidyText("word ".repeat(MAX_TEXT))).toHaveLength(MAX_TEXT);
  });
});

it("makes big pictures smaller and leaves small ones", () => {
  expect(readingSize(4800, 2400)).toEqual({ width: 2400, height: 1200 });
  expect(readingSize(800, 600)).toEqual({ width: 800, height: 600 });
});
