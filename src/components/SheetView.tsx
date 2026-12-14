import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, History, Plus, Redo2, Sparkles, Undo2, X } from "lucide-react";
import * as ipc from "../lib/ipc";
import { t } from "../lib/i18n";
import { blockOf, clipBlock, columnName, fillTarget, rangeName, rangeOf, rangeSum, step, within, type Block, type Pos } from "../lib/sheetGrid";
import type { CellRef, CommentAnchor, SheetFormat, SheetOp, SheetView as View } from "../types";

export { columnName };

/** One tab as csv, values not formulas, quoted the usual way. */
export function tabCsv(tab: View["computed"]["tabs"][number]): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [tab.columns.map(q).join(",")];
  for (const row of tab.cells) lines.push(row.map((c) => q(c.text)).join(","));
  return lines.join("\n") + "\n";
}

type Cell = View["computed"]["tabs"][number]["cells"][number][number];

/** A cell as the grid shows it: its number in the column's format, else its text. */
export function shown(c: Cell, format?: SheetFormat | null): string {
  if (c.number == null || c.error) return c.text;
  const n = c.number;
  switch (format) {
    case "money":
      return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case "pct":
      return `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
    case "int":
      return Math.round(n).toLocaleString();
    case "text":
      return c.text;
    default:
      return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
}

const FORMATS: (SheetFormat | null)[] = [null, "money", "pct", "int", "date", "text"];

type Menu = { kind: "col"; col: number } | { kind: "row"; row: number } | { kind: "tab"; tab: number };

/** One's own edits kept to go back over, at most this many. */
const UNDO_DEPTH = 50;

/**
 * The sheet page: tabs, a formula bar, the grid Hark computed (zero
 * tokens), the cells the agent changed since you last accepted marked
 * green with accept / undo above, and your own edits written straight
 * to the file, the way a sheet is edited: a click selects, a drag or
 * shift stretches the block, the keys walk the grid, typing starts the
 * edit (F2 edits what is there), delete empties the block; copy, cut and
 * paste trade text with any other sheet, and inside this one a copied
 * formula moves its references and a cut block takes along whatever
 * pointed at it; the square at the block's lower corner fills down or
 * right, the one at its upper corner drags it elsewhere; ⌘Z goes back
 * over your own edits. A column's letter opens its menu (insert,
 * remove, format), dragging the letter moves the column, its edge
 * resizes it; a row number opens the row menu; a tab is renamed on a
 * double click. Numbers are formatted in the window's locale, in the
 * column's format when it has one.
 */
export default function SheetView({
  space,
  id,
  onChanged,
  onAnchor,
  marks = [],
}: {
  space: string;
  id: string;
  onChanged?: () => void;
  /** The selected cell or block, as a comment's anchor (fase 14.3). */
  onAnchor?: (a: CommentAnchor | null) => void;
  /** Cells and blocks that carry an open comment: marked. */
  marks?: CommentAnchor[];
}) {
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState(0);
  /** The active cell, where a selection started. */
  const [sel, setSel] = useState<Pos | null>(null);
  /** The other corner of the block, when it is more than the active cell. */
  const [end, setEnd] = useState<Pos | null>(null);
  const [editing, setEditing] = useState<{ row: number; col: number; value: string } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [renaming, setRenaming] = useState<{ tab: number; value: string } | null>(null);
  const [newTab, setNewTab] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** An edit the sheet refused: said in the bar, the grid stays. */
  const [refused, setRefused] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const resize = useRef<{ col: number; startX: number; width: number; now: number } | null>(null);
  const [resizing, setResizing] = useState<{ col: number; width: number } | null>(null);
  const wrap = useRef<HTMLDivElement | null>(null);
  /** The block last copied or cut here, to know a paste of our own text. */
  const clip = useRef<{ text: string; tab: number; block: Block; cut: boolean } | null>(null);
  const [clipped, setClipped] = useState<{ tab: number; block: Block } | null>(null);
  /** What a drag is doing: stretching the block, filling from it, or moving it. */
  const drag = useRef<{ kind: "select" } | { kind: "fill"; to: Block | null } | { kind: "move"; grab: Pos; to: Pos | null } | null>(null);
  const [filling, setFilling] = useState<Block | null>(null);
  const [dropping, setDropping] = useState<Block | null>(null);
  /** The file's text before each of one's own edits, and after each one undone. */
  const undone = useRef<{ back: string[]; forth: string[]; expect: string | null }>({ back: [], forth: [], expect: null });
  const [, setSteps] = useState(0);
  const closing = useRef(false);

  const load = useCallback(async (): Promise<View | null> => {
    try {
      const v = await ipc.sheetView(space, id);
      setView(v);
      setError(null);
      return v;
    } catch (err) {
      setError(String(err));
      return null;
    }
  }, [space, id]);
  useEffect(() => {
    undone.current = { back: [], forth: [], expect: null };
    void load();
  }, [load]);

  const current = view?.computed.tabs[tab] ?? view?.computed.tabs[0];
  const tabIndex = view?.computed.tabs[tab] ? tab : 0;
  const changedHere = (view?.changed ?? []).filter((c) => c.tab === tabIndex);
  const isChanged = (row: number, col: number) => changedHere.some((c) => c.row === row && c.col === col);
  const selected = sel && current ? current.cells[sel.row]?.[sel.col] : undefined;
  const block: Block | null = sel ? rangeOf(sel, end ?? sel) : null;
  const many = !!block && block.rows * block.cols > 1;
  useEffect(() => {
    if (!block || !current) return onAnchor?.(null);
    const at = { kind: "cell" as const, tab: tabIndex, row: block.row, col: block.col, tab_name: current.name };
    onAnchor?.(many ? { ...at, rows: block.rows, cols: block.cols } : at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block?.row, block?.col, block?.rows, block?.cols, tabIndex]);
  const marked = (r: number, c: number) =>
    marks.some((m) => m.kind === "cell" && m.tab === tabIndex && within({ row: m.row, col: m.col, rows: Math.max(1, m.rows ?? 1), cols: Math.max(1, m.cols ?? 1) }, r, c));
  useEffect(() => {
    // The active cell stays in sight while the keys walk.
    wrap.current?.querySelector("td.sel")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [sel?.row, sel?.col]);

  /**
   * One edit of one's own: the file's text from before it is kept, so
   * ⌘Z can write it back. An edit that changed nothing is not a step.
   */
  async function own(act: () => Promise<unknown>) {
    const before = view?.raw ?? null;
    const u = undone.current;
    // The file moved under us (the agent wrote): our steps are about a file that is gone.
    if (u.expect != null && before !== u.expect) {
      u.back = [];
      u.forth = [];
    }
    try {
      await act();
      setRefused(null);
    } catch (err) {
      setRefused(String(err));
      return;
    }
    const v = await load();
    if (v && before != null && v.raw !== before) {
      u.back.push(before);
      if (u.back.length > UNDO_DEPTH) u.back.shift();
      u.forth = [];
    }
    u.expect = v?.raw ?? null;
    setSteps((n) => n + 1);
    onChanged?.();
  }
  /** One step back over one's own edits, or forth again: the text of then, written as a new version. */
  async function travel(back: boolean) {
    const u = undone.current;
    const [from, to] = back ? [u.back, u.forth] : [u.forth, u.back];
    if (!from.length) return;
    const fresh = await load();
    if (!fresh || fresh.raw !== u.expect) {
      u.back = [];
      u.forth = [];
      u.expect = fresh?.raw ?? null;
      setSteps((n) => n + 1);
      return;
    }
    const text = from.pop() as string;
    try {
      await ipc.artifactWrite(space, id, text);
      await ipc.artifactAccept(space, id);
      to.push(fresh.raw);
      setRefused(null);
    } catch (err) {
      from.push(text);
      setRefused(String(err));
    }
    const v = await load();
    u.expect = v?.raw ?? null;
    setSteps((n) => n + 1);
    onChanged?.();
  }

  async function accept() {
    await ipc.artifactAccept(space, id);
    const v = await load();
    undone.current.expect = v?.raw ?? null;
    onChanged?.();
  }
  async function undo() {
    const versions = await ipc.artifactVersions(space, id);
    const last = versions.at(-1);
    if (!last) return;
    await ipc.artifactRestore(space, id, last.at);
    await load();
    onChanged?.();
  }
  /** The cell's edit ends: written when it changed, and the active cell goes where the key says. */
  async function commit(at: CellRef, typed: string, then?: string) {
    if (closing.current) return;
    closing.current = true;
    setEditing(null);
    wrap.current?.focus();
    const was = current?.cells[at.row]?.[at.col]?.raw ?? "";
    if (then && current) {
      setSel(step({ row: at.row, col: at.col }, then, { rows: current.cells.length + 1, cols: current.columns.length }));
      setEnd(null);
    }
    if (typed.trim() === was.trim()) return;
    await own(() => ipc.sheetSetCell(space, id, at, typed));
  }
  function startEdit(at: Pos, value: string) {
    closing.current = false;
    setEditing({ ...at, value });
  }
  async function edit(op: SheetOp) {
    setMenu(null);
    // What was copied may no longer be where it was.
    if (op.op !== "paste") {
      clip.current = null;
      setClipped(null);
    }
    await own(() => ipc.sheetEdit(space, id, op));
  }
  function pick(at: Pos, stretch: boolean) {
    if (stretch && sel) setEnd(at);
    else {
      setSel(at);
      setEnd(null);
    }
  }

  // A drag over the cells: stretching the block, filling from it or moving it.
  function startDrag(what: NonNullable<typeof drag.current>) {
    drag.current = what;
    const up = () => {
      window.removeEventListener("mouseup", up);
      const d = drag.current;
      drag.current = null;
      setFilling(null);
      setDropping(null);
      if (!d || !block || !current) return;
      if (d.kind === "fill" && d.to) {
        void edit({ op: "paste", tab: tabIndex, row: block.row, col: block.col, cells: blockOf(current, block), from: [block.row, block.col], over: [d.to.rows, d.to.cols] });
        setSel({ row: d.to.row, col: d.to.col });
        setEnd({ row: d.to.row + d.to.rows - 1, col: d.to.col + d.to.cols - 1 });
      }
      if (d.kind === "move" && d.to && (d.to.row !== block.row || d.to.col !== block.col)) {
        void edit({ op: "move_range", tab: tabIndex, row: block.row, col: block.col, rows: block.rows, cols: block.cols, to_row: d.to.row, to_col: d.to.col });
        setSel(d.to);
        setEnd({ row: d.to.row + block.rows - 1, col: d.to.col + block.cols - 1 });
      }
    };
    window.addEventListener("mouseup", up);
  }
  function over(at: Pos) {
    const d = drag.current;
    if (!d || !block) return;
    if (d.kind === "select") setEnd(at);
    if (d.kind === "fill") {
      d.to = fillTarget(block, at);
      setFilling(d.to);
    }
    if (d.kind === "move") {
      d.to = { row: Math.max(0, at.row - d.grab.row), col: Math.max(0, at.col - d.grab.col) };
      setDropping({ ...d.to, rows: block.rows, cols: block.cols });
    }
  }

  function onKey(e: React.KeyboardEvent) {
    if (editing || !current) return;
    const shape = { rows: current.cells.length + 1, cols: current.columns.length };
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key;
    if (mod && key.toLowerCase() === "z") {
      e.preventDefault();
      void travel(!e.shiftKey);
      return;
    }
    if (mod && key.toLowerCase() === "y") {
      e.preventDefault();
      void travel(false);
      return;
    }
    if (mod && key.toLowerCase() === "a") {
      e.preventDefault();
      setSel({ row: 0, col: 0 });
      setEnd({ row: Math.max(0, shape.rows - 2), col: shape.cols - 1 });
      return;
    }
    if (!sel || mod || e.altKey) return;
    if (key.startsWith("Arrow") || key === "Home" || key === "End") {
      e.preventDefault();
      if (e.shiftKey) setEnd(step(end ?? sel, key, shape));
      else pick(step(sel, key, shape), false);
    } else if (key === "Tab" || key === "Enter") {
      e.preventDefault();
      pick(step(sel, e.shiftKey ? `Shift${key}` : key, shape), false);
    } else if (key === "F2") {
      e.preventDefault();
      startEdit(sel, selected?.raw ?? "");
    } else if ((key === "Delete" || key === "Backspace") && block) {
      e.preventDefault();
      void edit({ op: "clear", tab: tabIndex, row: block.row, col: block.col, rows: block.rows, cols: block.cols });
    } else if (key === "Escape") {
      setEnd(null);
      clip.current = null;
      setClipped(null);
    } else if (key.length === 1) {
      // A letter or a digit: the edit starts with it, over what was there.
      e.preventDefault();
      startEdit(sel, key);
    }
  }

  // The clipboard: text out as lines of tabs; text in from anywhere, and
  // our own text back as a copy that moves its formulas or a cut that moves.
  function onCopy(e: React.ClipboardEvent, cut: boolean) {
    if (editing || !block || !current) return;
    e.preventDefault();
    const text = clipBlock.write(blockOf(current, block));
    e.clipboardData.setData("text/plain", text);
    clip.current = { text, tab: tabIndex, block, cut };
    setClipped({ tab: tabIndex, block });
  }
  function onPaste(e: React.ClipboardEvent) {
    if (editing || !block || !current) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const ours = clip.current && clip.current.text === text && clip.current.tab === tabIndex ? clip.current : null;
    if (ours?.cut) {
      clip.current = null;
      setClipped(null);
      void edit({ op: "move_range", tab: tabIndex, row: ours.block.row, col: ours.block.col, rows: ours.block.rows, cols: ours.block.cols, to_row: block.row, to_col: block.col });
      setSel({ row: block.row, col: block.col });
      setEnd({ row: block.row + ours.block.rows - 1, col: block.col + ours.block.cols - 1 });
      return;
    }
    const cells = clipBlock.read(text);
    if (!cells.length) return;
    void edit({ op: "paste", tab: tabIndex, row: block.row, col: block.col, cells, from: ours ? [ours.block.row, ours.block.col] : null, over: many ? [block.rows, block.cols] : null });
    const h = Math.max(cells.length, block.rows);
    const w = Math.max(...cells.map((l) => l.length), block.cols);
    setSel({ row: block.row, col: block.col });
    setEnd(h * w > 1 ? { row: block.row + h - 1, col: block.col + w - 1 } : null);
  }
  async function copyCsv() {
    if (!current) return;
    await navigator.clipboard.writeText(tabCsv(current));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  // The column's edge: drag to resize, written on release.
  function startResize(e: React.MouseEvent, col: number, width: number) {
    e.preventDefault();
    e.stopPropagation();
    resize.current = { col, startX: e.clientX, width, now: width };
    setResizing({ col, width });
    const onMove = (ev: MouseEvent) => {
      if (!resize.current) return;
      resize.current.now = Math.max(40, resize.current.width + ev.clientX - resize.current.startX);
      setResizing({ col, width: resize.current.now });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const r = resize.current;
      resize.current = null;
      setResizing(null);
      if (r && r.now !== r.width) void edit({ op: "set_width", tab: tabIndex, col: r.col, width: Math.round(r.now) });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  if (error) return <div className="sheet-error">{t("sheet_open_err", { e: error })}</div>;
  if (!view) return <div className="sheet-loading dim">…</div>;
  if (view.error) {
    return (
      <div className="sheet-broken">
        <div className="sheet-error">{t("sheet_file_err", { e: view.error })}</div>
        <pre className="mono">{view.raw}</pre>
      </div>
    );
  }
  if (!current) return <div className="sheet-empty dim">{t("sheet_no_tabs")}</div>;

  const widthOf = (c: number) => (resizing?.col === c ? resizing.width : current.widths?.[c] ?? undefined);
  const formatOf = (c: number) => current.formats?.[c] ?? null;
  const colStyle = (c: number) => {
    const w = widthOf(c);
    return w ? { width: `${w}px`, minWidth: `${w}px`, maxWidth: `${w}px` } : undefined;
  };
  const rows = current.cells.length;

  const lines = [...current.cells, [] as Cell[]];
  const here = clipped && clipped.tab === tabIndex ? clipped.block : null;
  const sum = many && block ? rangeSum(current, block) : null;

  const editor = (r: number, c: number) => (
    <input
      autoFocus
      size={1}
      className="sheet-input mono"
      value={editing?.value ?? ""}
      onChange={(e) => editing && setEditing({ ...editing, value: e.target.value })}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (!editing) return;
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          void commit({ tab: tabIndex, row: r, col: c }, editing.value, e.shiftKey ? `Shift${e.key}` : e.key);
        }
        if (e.key === "Escape") {
          closing.current = true;
          setEditing(null);
          wrap.current?.focus();
        }
      }}
      onBlur={() => editing && void commit({ tab: tabIndex, row: r, col: c }, editing.value)}
    />
  );

  return (
    <div className="sheet-view" onClick={() => menu && setMenu(null)}>
      {view.changed.length > 0 && (
        <div className="sheet-banner">
          <Sparkles size={13} />
          <b>{t("sheet_changed_n", { n: view.changed.length })}</b>
          <span className="dim">{t("sheet_changed_hint")}</span>
          <span className="sheet-banner-acts">
            <button className="pill-btn" onClick={() => void undo()} title={t("sheet_undo_hint")}>
              <Undo2 size={11} /> {t("sheet_undo")}
            </button>
            <button className="pill-btn on" onClick={() => void accept()} title={t("sheet_accept_hint")}>
              <Check size={11} /> {t("sheet_accept")}
            </button>
          </span>
        </div>
      )}
      <div className="sheet-tabs">
        {view.computed.tabs.map((tb, i) =>
          renaming?.tab === i ? (
            <input
              key={`r${i}`}
              autoFocus
              className="sheet-tab-input"
              value={renaming.value}
              onChange={(e) => setRenaming({ tab: i, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const name = renaming.value.trim();
                  setRenaming(null);
                  if (name && name !== tb.name) void edit({ op: "rename_tab", tab: i, name });
                }
                if (e.key === "Escape") setRenaming(null);
              }}
              onBlur={() => setRenaming(null)}
            />
          ) : (
            <button
              key={tb.name}
              className={`sheet-tab ${i === tabIndex ? "on" : ""}`}
              title={t("sheet_rename_hint")}
              onClick={() => { setTab(i); setSel(null); setEnd(null); setEditing(null); setMenu(null); }}
              onDoubleClick={() => setRenaming({ tab: i, value: tb.name })}
              onContextMenu={(e) => { e.preventDefault(); setTab(i); setMenu({ kind: "tab", tab: i }); }}
            >
              {tb.name}
              {i === tabIndex && view.computed.tabs.length > 1 && (
                <span className="sheet-tab-x" title={t("sheet_remove_tab")} onClick={(e) => { e.stopPropagation(); void edit({ op: "remove_tab", tab: i }); }}>
                  <X size={9} />
                </span>
              )}
            </button>
          ),
        )}
        {newTab != null ? (
          <input
            autoFocus
            className="sheet-tab-input"
            placeholder={t("sheet_tab_name")}
            value={newTab}
            onChange={(e) => setNewTab(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const name = newTab.trim();
                setNewTab(null);
                if (name) void edit({ op: "add_tab", name });
              }
              if (e.key === "Escape") setNewTab(null);
            }}
            onBlur={() => setNewTab(null)}
          />
        ) : (
          <button className="sheet-tab add" onClick={() => setNewTab("")} title={t("sheet_add_tab")}>
            <Plus size={11} /> {t("sheet_add_tab")}
          </button>
        )}
        <span className="sheet-tabs-acts">
          <button className="pill-btn sheet-undo" disabled={!undone.current.back.length} onClick={() => void travel(true)} title={t("sheet_back_hint")} aria-label={t("sheet_back")}>
            <Undo2 size={11} />
          </button>
          <button className="pill-btn sheet-redo" disabled={!undone.current.forth.length} onClick={() => void travel(false)} title={t("sheet_forth_hint")} aria-label={t("sheet_forth")}>
            <Redo2 size={11} />
          </button>
          <button className="pill-btn" onClick={() => void copyCsv()} title={t("sheet_copy_csv_hint")}>
            <Copy size={11} /> {copied ? t("share_copied") : t("sheet_copy_csv")}
          </button>
          <span className="dim" title={t("sheet_versions_hint")}>
            <History size={11} /> {t("sheet_versions", { n: view.versions })}
          </span>
        </span>
      </div>
      <div className="sheet-bar">
        <span className="mono sheet-ref">{block ? rangeName(block) : ""}</span>
        <span className={`mono sheet-formula ${selected?.formula ? "f" : ""}`}>{selected?.raw ?? ""}</span>
        {sum && sum.count > 0 && <span className="mono sheet-sum">{t("sheet_sum", { n: sum.sum.toLocaleString(undefined, { maximumFractionDigits: 2 }) })}</span>}
        {refused ? (
          <span className="sheet-refused" role="alert">{t("sheet_refused", { e: refused })}</span>
        ) : (
          <span className="dim sheet-bar-hint" title={t("sheet_col_menu_hint")}>{t("sheet_formula_hint")}</span>
        )}
      </div>
      <div className="sheet-grid-wrap" ref={wrap} tabIndex={0} onKeyDown={onKey} onCopy={(e) => onCopy(e, false)} onCut={(e) => onCopy(e, true)} onPaste={onPaste}>
        <table className="sheet-grid">
          <thead>
            <tr>
              <th className="rh" />
              {current.columns.map((_, c) => (
                <th
                  key={c}
                  className={`ch ${menu?.kind === "col" && menu.col === c ? "on" : ""}`}
                  style={colStyle(c)}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData("text/hark-col", String(c)); e.dataTransfer.effectAllowed = "move"; }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = Number(e.dataTransfer.getData("text/hark-col"));
                    if (Number.isInteger(from) && from !== c) void edit({ op: "move_col", tab: tabIndex, from, to: c });
                  }}
                  onClick={(e) => { e.stopPropagation(); setMenu(menu?.kind === "col" && menu.col === c ? null : { kind: "col", col: c }); }}
                >
                  {columnName(c)}
                  {formatOf(c) && <span className="sheet-fmt-tag">{t(`sheet_fmt_${formatOf(c) as SheetFormat}`)}</span>}
                  <span className="sheet-col-edge" onMouseDown={(e) => startResize(e, c, widthOf(c) ?? (e.currentTarget.parentElement?.offsetWidth ?? 90))} />
                  {menu?.kind === "col" && menu.col === c && (
                    <div className="sheet-menu" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => void edit({ op: "insert_col", tab: tabIndex, at: c })}>{t("sheet_insert_left")}</button>
                      <button onClick={() => void edit({ op: "insert_col", tab: tabIndex, at: c + 1 })}>{t("sheet_insert_right")}</button>
                      <button onClick={() => void edit({ op: "remove_col", tab: tabIndex, at: c })}>{t("sheet_remove_col")}</button>
                      <div className="sheet-menu-title dim">{t("sheet_format")}</div>
                      {FORMATS.map((f) => (
                        <button key={f ?? "none"} className={formatOf(c) === f ? "on" : ""} onClick={() => void edit({ op: "set_format", tab: tabIndex, col: c, format: f })}>
                          {t(`sheet_fmt_${f ?? "none"}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </th>
              ))}
            </tr>
            <tr>
              <th className="rh">1</th>
              {current.columns.map((name, c) => (
                <th key={c} className="hd" style={colStyle(c)}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((row, r) => (
              <tr key={r} className={r === rows ? "sheet-add" : undefined}>
                <th className={`rh ${menu?.kind === "row" && menu.row === r ? "on" : ""}`} onClick={(e) => { if (r === rows) return; e.stopPropagation(); setMenu(menu?.kind === "row" && menu.row === r ? null : { kind: "row", row: r }); }}>
                  {r + 2}
                  {menu?.kind === "row" && menu.row === r && (
                    <div className="sheet-menu" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => void edit({ op: "insert_row", tab: tabIndex, at: r })}>{t("sheet_insert_above")}</button>
                      <button onClick={() => void edit({ op: "insert_row", tab: tabIndex, at: r + 1 })}>{t("sheet_insert_below")}</button>
                      <button onClick={() => void edit({ op: "remove_row", tab: tabIndex, at: r })}>{t("sheet_remove_row")}</button>
                    </div>
                  )}
                </th>
                {current.columns.map((_, c) => {
                  const cell = row[c] ?? { raw: "", text: "", formula: false };
                  const on = sel?.row === r && sel?.col === c;
                  const edit_ = editing?.row === r && editing?.col === c;
                  const inside = many && within(block, r, c);
                  const last = !!block && r === block.row + block.rows - 1 && c === block.col + block.cols - 1;
                  const first = !!block && r === block.row && c === block.col;
                  const cls = [
                    cell.number != null ? "num" : "",
                    cell.formula ? "f" : "",
                    isChanged(r, c) ? "changed" : "",
                    on ? "sel" : "",
                    inside ? "in" : "",
                    inside && block && r === block.row ? "et" : "",
                    inside && block && r === block.row + block.rows - 1 ? "eb" : "",
                    inside && block && c === block.col ? "el" : "",
                    inside && block && c === block.col + block.cols - 1 ? "er" : "",
                    cell.error ? "err" : "",
                    edit_ ? "editing" : "",
                    marked(r, c) ? "cm" : "",
                    within(here, r, c) ? "clipped" : "",
                    filling && within(filling, r, c) && !within(block, r, c) ? "filling" : "",
                    within(dropping, r, c) ? "dropping" : "",
                  ].filter(Boolean).join(" ");
                  return (
                    <td
                      key={c}
                      className={cls}
                      style={colStyle(c)}
                      title={cell.error ?? (cell.formula ? cell.raw : undefined)}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || edit_) return;
                        pick({ row: r, col: c }, e.shiftKey);
                        startDrag({ kind: "select" });
                      }}
                      onMouseEnter={() => over({ row: r, col: c })}
                      onClick={(e) => !edit_ && pick({ row: r, col: c }, e.shiftKey)}
                      onDoubleClick={() => startEdit({ row: r, col: c }, cell.raw)}
                    >
                      {edit_ ? editor(r, c) : shown(cell, formatOf(c))}
                      {first && !edit_ && !editing && (
                        <span
                          className="sheet-grip"
                          title={t("sheet_grip_hint")}
                          onMouseDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); startDrag({ kind: "move", grab: { row: 0, col: 0 }, to: null }); }}
                          onClick={(e) => e.stopPropagation()}
                        />
                      )}
                      {last && !edit_ && !editing && (
                        <span
                          className="sheet-fill"
                          title={t("sheet_fill_hint")}
                          onMouseDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); startDrag({ kind: "fill", to: null }); }}
                          onClick={(e) => e.stopPropagation()}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
