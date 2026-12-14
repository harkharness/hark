import type { SheetTab } from "../types";

/** A cell by its data position: row 0 is the grid's row 2, col 0 is A. */
export type Pos = { row: number; col: number };
/** A block of cells: its first cell and how far it goes. */
export type Block = { row: number; col: number; rows: number; cols: number };

/** A column index as its letter name: 0 → A, 26 → AA. */
export function columnName(i: number): string {
  let n = i;
  let out = "";
  for (;;) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    if (n < 26) break;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

/** The rectangle between where a selection started and where it is now. */
export function rangeOf(a: Pos, b: Pos): Block {
  const row = Math.min(a.row, b.row);
  const col = Math.min(a.col, b.col);
  return { row, col, rows: Math.abs(a.row - b.row) + 1, cols: Math.abs(a.col - b.col) + 1 };
}

export function within(b: Block | null, row: number, col: number): boolean {
  return !!b && row >= b.row && row < b.row + b.rows && col >= b.col && col < b.col + b.cols;
}

/** A block as a person names it: B3:D4, or B3 when it is one cell. */
export function rangeName(b: Block): string {
  const first = `${columnName(b.col)}${b.row + 2}`;
  if (b.rows * b.cols === 1) return first;
  return `${first}:${columnName(b.col + b.cols - 1)}${b.row + b.rows + 1}`;
}

/** The numbers a block holds, added, and how many they are. */
export function rangeSum(tab: SheetTab, b: Block): { sum: number; count: number } {
  let sum = 0;
  let count = 0;
  for (let r = b.row; r < b.row + b.rows; r++) {
    for (let c = b.col; c < b.col + b.cols; c++) {
      const cell = tab.cells[r]?.[c];
      if (cell && cell.number != null && !cell.error) {
        sum += cell.number;
        count += 1;
      }
    }
  }
  return { sum, count };
}

/** What each cell of a block holds, as typed: a formula stays a formula. */
export function blockOf(tab: SheetTab, b: Block): string[][] {
  const out: string[][] = [];
  for (let r = b.row; r < b.row + b.rows; r++) {
    const line: string[] = [];
    for (let c = b.col; c < b.col + b.cols; c++) line.push(tab.cells[r]?.[c]?.raw ?? "");
    out.push(line);
  }
  return out;
}

/**
 * A block as the text sheets trade on the clipboard: lines of cells
 * split by tabs, a cell in quotes when it holds a tab, a line end or
 * starts with a quote.
 */
export const clipBlock = {
  write(block: string[][]): string {
    const cell = (s: string) => (/[\t\n\r]/.test(s) || s.startsWith('"') ? `"${s.replace(/"/g, '""')}"` : s);
    return block.map((line) => line.map(cell).join("\t")).join("\n");
  },
  read(text: string): string[][] {
    const out: string[][] = [];
    if (text === "") return out;
    let line: string[] = [];
    let cell = "";
    let i = 0;
    let fresh = true; // at the start of a cell
    const endCell = () => {
      line.push(cell);
      cell = "";
      fresh = true;
    };
    const endLine = () => {
      endCell();
      out.push(line);
      line = [];
    };
    while (i < text.length) {
      const ch = text[i];
      if (fresh && ch === '"') {
        i += 1;
        for (;;) {
          if (i >= text.length) break;
          if (text[i] === '"' && text[i + 1] === '"') {
            cell += '"';
            i += 2;
          } else if (text[i] === '"') {
            i += 1;
            break;
          } else {
            cell += text[i];
            i += 1;
          }
        }
        fresh = false;
        continue;
      }
      if (ch === "\t") {
        endCell();
        i += 1;
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
        i += 1;
        endLine();
        // One last line end closes the block, it is not an empty line.
        if (i >= text.length) return out;
      } else {
        cell += ch;
        fresh = false;
        i += 1;
      }
    }
    endLine();
    return out;
  },
};

export type StepKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Tab" | "ShiftTab" | "Enter" | "ShiftEnter" | "Home" | "End";

/** Where a key takes the active cell, inside a grid of that shape. */
export function step(at: Pos, key: string, shape: { rows: number; cols: number }): Pos {
  const clamp = (p: Pos): Pos => ({ row: Math.max(0, Math.min(shape.rows - 1, p.row)), col: Math.max(0, Math.min(shape.cols - 1, p.col)) });
  switch (key) {
    case "ArrowUp":
    case "ShiftEnter":
      return clamp({ row: at.row - 1, col: at.col });
    case "ArrowDown":
    case "Enter":
      return clamp({ row: at.row + 1, col: at.col });
    case "ArrowLeft":
      return clamp({ row: at.row, col: at.col - 1 });
    case "ArrowRight":
      return clamp({ row: at.row, col: at.col + 1 });
    case "Tab":
      if (at.col + 1 < shape.cols) return { row: at.row, col: at.col + 1 };
      return at.row + 1 < shape.rows ? { row: at.row + 1, col: 0 } : at;
    case "ShiftTab":
      if (at.col > 0) return { row: at.row, col: at.col - 1 };
      return at.row > 0 ? { row: at.row - 1, col: shape.cols - 1 } : at;
    case "Home":
      return { row: at.row, col: 0 };
    case "End":
      return { row: at.row, col: shape.cols - 1 };
    default:
      return at;
  }
}

/**
 * The block the fill handle would cover with the pointer over `at`: the
 * source grown down or to the right, whichever went further; nothing
 * while the pointer has not left the source that way.
 */
export function fillTarget(from: Block, at: Pos): Block | null {
  const down = at.row - (from.row + from.rows - 1);
  const right = at.col - (from.col + from.cols - 1);
  if (down <= 0 && right <= 0) return null;
  if (down >= right) return { ...from, rows: from.rows + down };
  return { ...from, cols: from.cols + right };
}
