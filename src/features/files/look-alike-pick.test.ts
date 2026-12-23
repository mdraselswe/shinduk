import { describe, expect, it } from "vitest";
import { keepOne, stillThere, toggleIn } from "./look-alike-pick";

const g = (...ids: string[]) => ids.map((id) => ({ id }));

describe("look-alike groups", () => {
  it("keep one photo when the kept one was deleted elsewhere", () => {
    // A was kept, B and C ticked; A went to the Trash from the viewer.
    const groups = stillThere([g("a", "b", "c")], new Set(["b", "c"]));
    expect(groups).toEqual([g("b", "c")]);
    expect([...keepOne(groups, new Set(["b", "c"]))]).toEqual(["c"]);
  });

  it("drop a group with one photo left", () => {
    expect(stillThere([g("a", "b")], new Set(["b"]))).toEqual([]);
  });

  it("ticking the last kept one swaps which stays", () => {
    const group = g("a", "b");
    expect([...toggleIn(group, new Set(["b"]), "a")]).toEqual(["a"]);
    expect([...toggleIn(group, new Set(["b"]), "b")]).toEqual([]);
  });
});
