// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { SheetView as View } from "../types";

const calls = vi.hoisted(() => ({
  accept: vi.fn(async () => undefined),
  restore: vi.fn(async () => undefined),
  setCell: vi.fn(async () => undefined),
  edit: vi.fn(async () => undefined),
  clipboard: vi.fn(async () => undefined),
  write: vi.fn(async () => undefined),
  // The file's text as the window last read it: an edit changes it.
  file: { n: 0 },
}));

const view: View = {
  computed: {
    title: "Custos de infra",
    tabs: [
      {
        name: "Mensal",
        columns: ["mês", "infra"],
        formats: [null, "money"],
        widths: [140, null],
        cells: [
          [{ raw: "set/26", text: "set/26", formula: false }, { raw: "412", text: "412", formula: false, number: 412 }],
          [{ raw: "out/26", text: "out/26", formula: false }, { raw: "=B2*1.03", text: "424.36", formula: true, number: 424.36 }],
          [{ raw: "erro", text: "erro", formula: false }, { raw: "=FOO(1)", text: "#NOME?", formula: true, error: "#NOME?" }],
        ],
      },
      { name: "Por serviço", columns: ["serviço"], cells: [[{ raw: "api", text: "api", formula: false }]] },
    ],
  },
  changed: [{ tab: 0, row: 1, col: 1 }],
  versions: 2,
  raw: "{}",
};

vi.mock("../lib/ipc", () => ({
  sheetView: async () => ({ ...view, raw: `{"n":${calls.file.n}}` }),
  sheetSetCell: async (...a: unknown[]) => { calls.file.n += 1; return (calls.setCell as (...x: unknown[]) => Promise<undefined>)(...a); },
  sheetEdit: async (...a: unknown[]) => { calls.file.n += 1; return (calls.edit as (...x: unknown[]) => Promise<undefined>)(...a); },
  artifactWrite: async (...a: unknown[]) => { calls.file.n += 1; return (calls.write as (...x: unknown[]) => Promise<undefined>)(...a); },
  artifactAccept: calls.accept,
  artifactRestore: calls.restore,
  artifactVersions: async () => [{ at: "2026-11-10T10:00:00Z", bytes: 400 }, { at: "2026-11-10T10:05:00Z", bytes: 420 }],
}));

import SheetView from "./SheetView";
import { t } from "../lib/i18n";

Object.assign(navigator, { clipboard: { writeText: calls.clipboard } });
afterEach(() => {
  cleanup();
  calls.edit.mockClear();
  calls.setCell.mockClear();
  calls.write.mockClear();
  calls.accept.mockClear();
  calls.file.n = 0;
});

/** The grid as the keys and the clipboard reach it. */
const gridOf = (container: HTMLElement) => container.querySelector(".sheet-grid-wrap") as HTMLElement;
const refOf = (container: HTMLElement) => (container.querySelector(".sheet-ref") as HTMLElement).textContent;

describe("the sheet viewer", () => {
  it("shows the computed values, marks the agent's changes and names a cell's error", async () => {
    const { findByText, getByText, getByTitle } = render(<SheetView space="tulipa" id="custos" />);
    expect(await findByText("424.36")).toBeTruthy();
    // The changed cell wears the mark; the banner counts it.
    expect(getByText("424.36").closest("td")!.className).toContain("changed");
    expect(getByText(t("sheet_changed_n", { n: 1 }))).toBeTruthy();
    // An error cell shows its name and says why on hover.
    expect(getByTitle("#NOME?")).toBeTruthy();
    // Both tabs are there; the second opens on click.
    fireEvent.click(getByText("Por serviço"));
    expect(getByText("api")).toBeTruthy();
  });

  it("accepting takes the changes and undoing goes back to the baseline", async () => {
    const { findByText, getByText } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText(t("sheet_accept")));
    await waitFor(() => expect(calls.accept).toHaveBeenCalledWith("tulipa", "custos"));
    fireEvent.click(getByText(t("sheet_undo")));
    await waitFor(() => expect(calls.restore).toHaveBeenCalledWith("tulipa", "custos", "2026-11-10T10:05:00Z"));
  });

  it("a selected cell shows its formula in the bar, and typing into it writes the file", async () => {
    const { findByText, getByText, getByDisplayValue } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText("424.36"));
    expect(getByText("=B2*1.03")).toBeTruthy();
    fireEvent.doubleClick(getByText("424.36"));
    const input = getByDisplayValue("=B2*1.03") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "440" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.setCell).toHaveBeenCalledWith("tulipa", "custos", { tab: 0, row: 1, col: 1 }, "440"));
  });

  it("copies the open tab as csv with values, not formulas", async () => {
    const { findByText, getByText } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText(t("sheet_copy_csv")));
    await waitFor(() => expect(calls.clipboard).toHaveBeenCalledWith("mês,infra\nset/26,412\nout/26,424.36\nerro,#NOME?\n"));
  });

  it("a column's format shapes its numbers and its width is the file's", async () => {
    const { findByText, container } = render(<SheetView space="tulipa" id="custos" />);
    expect(await findByText((412).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))).toBeTruthy();
    const first = container.querySelector("th.hd") as HTMLElement;
    expect(first.style.width).toBe("140px");
  });

  it("the column menu inserts, removes and formats; the row menu inserts and removes", async () => {
    const { findByText, getByText, getAllByText } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("set/26");
    fireEvent.click(getByText("B"));
    fireEvent.click(getByText(t("sheet_insert_right")));
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "insert_col", tab: 0, at: 2 }));
    fireEvent.click(getByText("B"));
    fireEvent.click(getByText(t("sheet_fmt_pct")));
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "set_format", tab: 0, col: 1, format: "pct" }));
    fireEvent.click(getByText("A"));
    fireEvent.click(getByText(t("sheet_remove_col")));
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "remove_col", tab: 0, at: 0 }));
    // Row 3 (data row 1): the header "3" opens the row menu.
    fireEvent.click(getAllByText("3")[0]);
    fireEvent.click(getByText(t("sheet_insert_above")));
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "insert_row", tab: 0, at: 1 }));
  });

  it("tabs are renamed on a double click and added with the plus", async () => {
    const { findByText, getByText, getByDisplayValue, getByPlaceholderText } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("set/26");
    fireEvent.doubleClick(getByText("Mensal"));
    const input = getByDisplayValue("Mensal") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2026" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "rename_tab", tab: 0, name: "2026" }));
    fireEvent.click(getByText(t("sheet_add_tab")));
    const name = getByPlaceholderText(t("sheet_tab_name")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Notas" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "add_tab", name: "Notas" }));
  });

  it("the keys walk the grid, shift stretches the block and the bar adds it up", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText("424.36"));
    expect(refOf(container)).toBe("B3");
    const grid = gridOf(container);
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    expect(refOf(container)).toBe("B2");
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    expect(refOf(container)).toBe("B2:B3");
    expect(container.querySelector(".sheet-sum")!.textContent).toBe(t("sheet_sum", { n: (836.36).toLocaleString(undefined, { maximumFractionDigits: 2 }) }));
    expect(container.querySelectorAll("td.in").length).toBe(2);
    // Tab leaves the block for the next cell, wrapping to the next line.
    fireEvent.keyDown(grid, { key: "Tab" });
    expect(refOf(container)).toBe("A3");
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(refOf(container)).toBe("A4");
  });

  it("typing starts the edit with what was typed, and enter writes it and goes down", async () => {
    const { findByText, getByText, getByDisplayValue, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText("412.00"));
    fireEvent.keyDown(gridOf(container), { key: "9" });
    const input = getByDisplayValue("9") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "95" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.setCell).toHaveBeenCalledWith("tulipa", "custos", { tab: 0, row: 0, col: 1 }, "95"));
    await waitFor(() => expect(refOf(container)).toBe("B3"));
    // F2 edits what the cell holds, in place.
    fireEvent.keyDown(gridOf(container), { key: "F2" });
    expect(getByDisplayValue("=B2*1.03")).toBeTruthy();
  });

  it("delete empties the block in one edit", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText("set/26"));
    fireEvent.click(getByText("424.36"), { shiftKey: true });
    expect(refOf(container)).toBe("A2:B3");
    fireEvent.keyDown(gridOf(container), { key: "Delete" });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "clear", tab: 0, row: 0, col: 0, rows: 2, cols: 2 }));
  });

  it("a block copied here is pasted with its formulas moved, and text from outside as it came", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    const grid = gridOf(container);
    let held = "";
    const clipboardData = { setData: (_: string, text: string) => { held = text; }, getData: () => held };
    fireEvent.click(getByText("424.36"));
    fireEvent.copy(grid, { clipboardData });
    expect(held).toBe("=B2*1.03");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.paste(grid, { clipboardData });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "paste", tab: 0, row: 2, col: 1, cells: [["=B2*1.03"]], from: [1, 1], over: null }));
    // Two lines of two cells written somewhere else.
    held = "1\t2\r\n3\t4\r\n";
    fireEvent.click(getByText("set/26"));
    fireEvent.paste(grid, { clipboardData });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "paste", tab: 0, row: 0, col: 0, cells: [["1", "2"], ["3", "4"]], from: null, over: null }));
  });

  it("one cell pasted over a block fills the block", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    const grid = gridOf(container);
    let held = "";
    const clipboardData = { setData: (_: string, text: string) => { held = text; }, getData: () => held };
    fireEvent.click(getByText("424.36"));
    fireEvent.copy(grid, { clipboardData });
    fireEvent.click(getByText("set/26"));
    fireEvent.click(getByText("erro"), { shiftKey: true });
    fireEvent.paste(grid, { clipboardData });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "paste", tab: 0, row: 0, col: 0, cells: [["=B2*1.03"]], from: [1, 1], over: [3, 1] }));
  });

  it("a block cut here and pasted is moved, with what pointed at it", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    const grid = gridOf(container);
    let held = "";
    const clipboardData = { setData: (_: string, text: string) => { held = text; }, getData: () => held };
    fireEvent.click(getByText("set/26"));
    fireEvent.click(getByText("out/26"), { shiftKey: true });
    fireEvent.cut(grid, { clipboardData });
    expect(held).toBe("set/26\nout/26");
    expect(calls.edit).not.toHaveBeenCalled();
    fireEvent.click(getByText("erro"));
    fireEvent.paste(grid, { clipboardData });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "move_range", tab: 0, row: 0, col: 0, rows: 2, cols: 1, to_row: 2, to_col: 0 }));
  });

  it("the handle at the corner fills down to where it is let go", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText("424.36"));
    fireEvent.mouseDown(container.querySelector(".sheet-fill") as HTMLElement, { button: 0 });
    fireEvent.mouseEnter(getByText("#NOME?").closest("td") as HTMLElement);
    expect(container.querySelectorAll("td.filling").length).toBe(1);
    fireEvent.mouseUp(window);
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "paste", tab: 0, row: 1, col: 1, cells: [["=B2*1.03"]], from: [1, 1], over: [2, 1] }));
  });

  it("the grip at the other corner drags the block to another place", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    fireEvent.click(getByText("set/26"));
    fireEvent.click(getByText("out/26"), { shiftKey: true });
    fireEvent.mouseDown(container.querySelector(".sheet-grip") as HTMLElement, { button: 0 });
    fireEvent.mouseEnter(getByText("424.36").closest("td") as HTMLElement);
    fireEvent.mouseUp(window);
    await waitFor(() => expect(calls.edit).toHaveBeenCalledWith("tulipa", "custos", { op: "move_range", tab: 0, row: 0, col: 0, rows: 2, cols: 1, to_row: 1, to_col: 1 }));
  });

  it("undo writes back what the file held before one's own edit, and redo what it held after", async () => {
    const { findByText, getByText, container } = render(<SheetView space="tulipa" id="custos" />);
    await findByText("424.36");
    const grid = gridOf(container);
    // Nothing of one's own yet: the key does nothing.
    fireEvent.keyDown(grid, { key: "z", metaKey: true });
    fireEvent.click(getByText("set/26"));
    fireEvent.keyDown(grid, { key: "Delete" });
    await waitFor(() => expect(calls.edit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container.querySelector(".sheet-undo")!.hasAttribute("disabled")).toBe(false));
    expect(calls.write).not.toHaveBeenCalled();
    fireEvent.keyDown(grid, { key: "z", metaKey: true });
    await waitFor(() => expect(calls.write).toHaveBeenCalledWith("tulipa", "custos", '{"n":0}'));
    await waitFor(() => expect(calls.accept).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector(".sheet-redo")!.hasAttribute("disabled")).toBe(false));
    fireEvent.keyDown(grid, { key: "z", metaKey: true, shiftKey: true });
    await waitFor(() => expect(calls.write).toHaveBeenCalledWith("tulipa", "custos", '{"n":1}'));
  });

  it("a block is what a comment points at, and a commented block is marked whole", async () => {
    const onAnchor = vi.fn();
    const { findByText, getByText } = render(
      <SheetView space="tulipa" id="custos" onAnchor={onAnchor} marks={[{ kind: "cell", tab: 0, row: 0, col: 0, rows: 2, cols: 2 }]} />,
    );
    await findByText("424.36");
    expect(getByText("424.36").closest("td")!.className).toContain("cm");
    expect(getByText("erro").closest("td")!.className).not.toContain("cm");
    fireEvent.click(getByText("set/26"));
    expect(onAnchor).toHaveBeenLastCalledWith({ kind: "cell", tab: 0, row: 0, col: 0, tab_name: "Mensal" });
    fireEvent.click(getByText("424.36"), { shiftKey: true });
    expect(onAnchor).toHaveBeenLastCalledWith({ kind: "cell", tab: 0, row: 0, col: 0, tab_name: "Mensal", rows: 2, cols: 2 });
  });
});
