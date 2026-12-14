import { describe, expect, it } from "vitest";
import { blockOf, clipBlock, fillTarget, rangeName, rangeOf, rangeSum, step, within } from "./sheetGrid";
import type { SheetTab } from "../types";

const tab: SheetTab = {
  name: "Mensal",
  columns: ["mês", "infra", "db", "total"],
  cells: [
    [{ raw: "set", text: "set", formula: false }, { raw: "412", text: "412", formula: false, number: 412 }, { raw: "96", text: "96", formula: false, number: 96 }, { raw: "=B2+C2", text: "508", formula: true, number: 508 }],
    [{ raw: "out", text: "out", formula: false }, { raw: "438", text: "438", formula: false, number: 438 }, { raw: "101", text: "101", formula: false, number: 101 }, { raw: "=B3+C3", text: "539", formula: true, number: 539 }],
    [{ raw: "nov", text: "nov", formula: false }, { raw: "451", text: "451", formula: false, number: 451 }],
  ],
};

describe("a block of a sheet", () => {
  it("is the rectangle between where the selection started and where it is", () => {
    expect(rangeOf({ row: 3, col: 2 }, { row: 1, col: 1 })).toEqual({ row: 1, col: 1, rows: 3, cols: 2 });
    expect(rangeOf({ row: 0, col: 0 }, { row: 0, col: 0 })).toEqual({ row: 0, col: 0, rows: 1, cols: 1 });
    expect(within({ row: 1, col: 1, rows: 3, cols: 2 }, 3, 2)).toBe(true);
    expect(within({ row: 1, col: 1, rows: 3, cols: 2 }, 4, 2)).toBe(false);
    expect(within(null, 0, 0)).toBe(false);
  });

  it("is named by its corners, in the grid's own rows", () => {
    expect(rangeName({ row: 1, col: 1, rows: 2, cols: 3 })).toBe("B3:D4");
    expect(rangeName({ row: 0, col: 27, rows: 1, cols: 1 })).toBe("AB2");
  });

  it("adds the numbers it holds and counts them", () => {
    expect(rangeSum(tab, { row: 0, col: 1, rows: 2, cols: 3 })).toEqual({ sum: 2094, count: 6 });
    expect(rangeSum(tab, { row: 0, col: 0, rows: 9, cols: 1 })).toEqual({ sum: 0, count: 0 });
  });

  it("is copied as what each cell holds, formulas as formulas, and empty past the edge", () => {
    expect(blockOf(tab, { row: 0, col: 2, rows: 3, cols: 2 })).toEqual([["96", "=B2+C2"], ["101", "=B3+C3"], ["", ""]]);
  });
});

describe("text from the clipboard", () => {
  it("goes out as lines of tabs and comes back as the same block", () => {
    const block = [["96", "=B2+C2"], ["101", ""]];
    const text = clipBlock.write(block);
    expect(text).toBe("96\t=B2+C2\n101\t");
    expect(clipBlock.read(text)).toEqual(block);
  });

  it("reads what other sheets write: windows line ends, one last line end, quoted cells", () => {
    expect(clipBlock.read("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(clipBlock.read('"two\nlines"\t"say ""hi"""\nplain\t1')).toEqual([["two\nlines", 'say "hi"'], ["plain", "1"]]);
    expect(clipBlock.read("alone")).toEqual([["alone"]]);
    expect(clipBlock.read("")).toEqual([]);
  });

  it("quotes on the way out only what would break the lines", () => {
    expect(clipBlock.write([["a\tb", 'c"d'], ["e\nf", "g"]])).toBe('"a\tb"\tc"d\n"e\nf"\tg');
    expect(clipBlock.read(clipBlock.write([["a\tb", 'c"d'], ["e\nf", "g"]]))).toEqual([["a\tb", 'c"d'], ["e\nf", "g"]]);
  });
});

describe("walking the grid with the keys", () => {
  const shape = { rows: 4, cols: 3 };
  it("moves one cell and stops at the edges", () => {
    expect(step({ row: 1, col: 1 }, "ArrowDown", shape)).toEqual({ row: 2, col: 1 });
    expect(step({ row: 0, col: 0 }, "ArrowUp", shape)).toEqual({ row: 0, col: 0 });
    expect(step({ row: 3, col: 2 }, "ArrowDown", shape)).toEqual({ row: 3, col: 2 });
    expect(step({ row: 1, col: 2 }, "ArrowRight", shape)).toEqual({ row: 1, col: 2 });
    expect(step({ row: 1, col: 1 }, "ArrowLeft", shape)).toEqual({ row: 1, col: 0 });
  });

  it("tab goes to the next cell and wraps to the next line; enter goes down", () => {
    expect(step({ row: 1, col: 1 }, "Tab", shape)).toEqual({ row: 1, col: 2 });
    expect(step({ row: 1, col: 2 }, "Tab", shape)).toEqual({ row: 2, col: 0 });
    expect(step({ row: 1, col: 0 }, "ShiftTab", shape)).toEqual({ row: 0, col: 2 });
    expect(step({ row: 1, col: 1 }, "Enter", shape)).toEqual({ row: 2, col: 1 });
    expect(step({ row: 1, col: 1 }, "ShiftEnter", shape)).toEqual({ row: 0, col: 1 });
    expect(step({ row: 1, col: 1 }, "Home", shape)).toEqual({ row: 1, col: 0 });
    expect(step({ row: 1, col: 1 }, "End", shape)).toEqual({ row: 1, col: 2 });
    expect(step({ row: 1, col: 1 }, "x", shape)).toEqual({ row: 1, col: 1 });
  });
});

describe("the fill handle", () => {
  const from = { row: 1, col: 1, rows: 2, cols: 1 };
  it("grows the block down or to the right, whichever the pointer went further", () => {
    expect(fillTarget(from, { row: 5, col: 1 })).toEqual({ row: 1, col: 1, rows: 5, cols: 1 });
    expect(fillTarget(from, { row: 2, col: 4 })).toEqual({ row: 1, col: 1, rows: 2, cols: 4 });
    expect(fillTarget(from, { row: 6, col: 3 })).toEqual({ row: 1, col: 1, rows: 6, cols: 1 });
  });
  it("is nothing while the pointer is still inside the block, or above and to the left of it", () => {
    expect(fillTarget(from, { row: 2, col: 1 })).toBeNull();
    expect(fillTarget(from, { row: 0, col: 0 })).toBeNull();
  });
});
