import { t } from "./i18n";
import { MAX_HTML_CHARS, MAX_STEP_CHARS, MAX_STEPS, piecePath, quotedLine } from "./piece";
import type { CommentAnchor } from "../types";

/** `@hark` as a word, any case: the comment is a request (mirror of domain::comments). */
export function mentionsHark(text: string): boolean {
  return /(^|[^\w@])@hark(?![\w])/i.test(text);
}

/** A column index as its letter name (mirror of sheet::column_name). */
function letter(i: number): string {
  let n = i;
  let out = "";
  for (;;) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    if (n < 26) break;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

/** The anchor as the person reads it. */
export function anchorLabel(a: CommentAnchor): string {
  switch (a.kind) {
    case "page":
      return t("cm_anchor_page");
    case "cell": {
      const [rows, cols] = [Math.max(1, a.rows ?? 1), Math.max(1, a.cols ?? 1)];
      const tab = a.tab_name ?? String(a.tab + 1);
      const first = `${letter(a.col)}${a.row + 2}`;
      if (rows * cols === 1) return t("cm_anchor_cell", { c: first, t: tab });
      return t("cm_anchor_range", { c: `${first}:${letter(a.col + cols - 1)}${a.row + rows + 1}`, t: tab });
    }
    case "note":
      return t("cm_anchor_note", { id: a.id });
    case "panel":
      return t("cm_anchor_panel", { t: a.title ?? String(a.index + 1) });
    case "slide":
      return t("cm_anchor_slide", { n: a.n + 1 });
    case "scene": {
      // The name is the page's own text: one quoted line.
      const name = quotedLine(a.name, 80);
      return name ? t("cm_anchor_scene_named", { n: a.n + 1, s: name }) : t("cm_anchor_scene", { n: a.n + 1 });
    }
    case "quote":
      return t("cm_anchor_quote", { q: a.text.split(/\s+/).join(" ").slice(0, 80) });
    case "region": {
      const r = (n: number) => String(Math.round(n));
      const shape =
        a.points && a.points.length > 1
          ? t("cm_anchor_stroke", { x: r(a.x), y: r(a.y), w: r(a.w), h: r(a.h) })
          : a.w < 1 && a.h < 1
            ? t("cm_anchor_point", { x: r(a.x), y: r(a.y) })
            : t("cm_anchor_region", { x: r(a.x), y: r(a.y), w: r(a.w), h: r(a.h) });
      // On a design the sheet is an artboard, said by its name.
      const slide = a.board?.trim() ? t("cm_anchor_region_board", { b: a.board.trim() }) : a.slide != null ? t("cm_anchor_region_slide", { n: a.slide + 1 }) : "";
      const over = a.over?.trim() ? t("cm_anchor_over", { q: a.over.trim().split(/\s+/).join(" ").slice(0, 80) }) : "";
      return `${shape}${slide}${over}`;
    }
    case "element": {
      // Everything here is the page's own text, and the file it is kept
      // in is on disk: read as one quoted line each, whatever it says.
      const steps = pieceSteps(a.path);
      const r = (n: number) => String(Math.round(n));
      const name = steps.length ? t("cm_anchor_piece", { p: piecePath(steps) }) : t("cm_anchor_piece_at", { x: r(a.x), y: r(a.y), w: r(a.w), h: r(a.h) });
      const board = quotedLine(a.board, 80);
      // The artboard is the first step of the path already.
      const at = board ? (steps[0] === board ? "" : t("cm_anchor_region_board", { b: board })) : a.slide != null ? t("cm_anchor_region_slide", { n: a.slide + 1 }) : "";
      const words = quotedLine(a.text, 100);
      return `${name}${at}${words ? t("cm_anchor_piece_text", { q: words }) : ""}`;
    }
  }
}

const pieceSteps = (path: unknown): string[] =>
  (Array.isArray(path) ? path : [])
    .map((step) => quotedLine(step, MAX_STEP_CHARS))
    .filter(Boolean)
    .slice(0, MAX_STEPS);

/** The anchor as it is said to a chat: a piece goes with the start of
 *  its html, quoted, so the agent finds it in the file. */
export function anchorSaid(a: CommentAnchor): string {
  const html = a.kind === "element" ? quotedLine(a.html, MAX_HTML_CHARS) : "";
  return html ? `${anchorLabel(a)}\n> ${html}` : anchorLabel(a);
}

/** Two anchors name the same place. */
export function sameAnchor(a: CommentAnchor, b: CommentAnchor): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "page":
      return true;
    case "cell":
      return b.kind === "cell" && a.tab === b.tab && a.row === b.row && a.col === b.col && (a.rows ?? 1) === (b.rows ?? 1) && (a.cols ?? 1) === (b.cols ?? 1);
    case "note":
      return b.kind === "note" && a.id === b.id;
    case "panel":
      return b.kind === "panel" && a.index === b.index;
    case "slide":
      return b.kind === "slide" && a.n === b.n;
    case "scene":
      // The place in the order is the scene; its name may be rewritten.
      return b.kind === "scene" && a.n === b.n;
    case "quote":
      return b.kind === "quote" && a.text === b.text;
    case "region":
      return b.kind === "region" && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && (a.slide ?? null) === (b.slide ?? null);
    case "element": {
      if (b.kind !== "element" || (a.slide ?? null) !== (b.slide ?? null) || (a.board ?? null) !== (b.board ?? null)) return false;
      // A piece is the same piece wherever the page moved it; one that
      // nothing names is only where it was.
      if (a.path.length || b.path.length) return a.path.join("\n") === b.path.join("\n") && (a.text ?? null) === (b.text ?? null);
      return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
    }
  }
}
