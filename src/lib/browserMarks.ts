/**
 * Marks made on a page of the browser panel, as words for a chat. The
 * marks are what the page said about what the person clicked, already
 * read by the shell's guard (domain::browser_marks). They become a
 * draft in the chat's field, never a message by themselves, and they
 * are quoted again here, where the sentence is made: one visible line
 * each, inside quotes they cannot close (SECURITY.md).
 *
 * Pure.
 */
import { t } from "./i18n";
import { MAX_HTML_CHARS, MAX_STEP_CHARS, piecePath, quotedLine } from "./piece";

export type BrowserMark = { path: string[]; text: string | null; html: string | null };

/** The marks of a `hark-browser-marks` event, by their shape. */
export function marksFrom(payload: unknown): BrowserMark[] {
  const list = (payload as { marks?: unknown } | null)?.marks;
  if (!Array.isArray(list)) return [];
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  return list
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object")
    .map((m) => ({ path: Array.isArray(m.path) ? m.path.filter((s): s is string => typeof s === "string") : [], text: text(m.text), html: text(m.html) }));
}

/** What goes into the chat's field: the page, then each mark, numbered,
 *  with the start of its html on a quoted line. The person writes what
 *  they want under it. */
export function marksText(url: string, marks: BrowserMark[]): string {
  if (!marks.length) return "";
  const lines = [t("bm_at", { url: quotedLine(url, 300) })];
  marks.forEach((m, i) => {
    const steps = m.path.map((s) => quotedLine(s, MAX_STEP_CHARS)).filter(Boolean);
    const words = quotedLine(m.text, 100);
    lines.push(`${i + 1}. ${steps.length ? t("cm_anchor_piece", { p: piecePath(steps) }) : t("bm_plain")}${words ? t("cm_anchor_piece_text", { q: words }) : ""}`);
    const html = quotedLine(m.html, MAX_HTML_CHARS);
    if (html) lines.push(`> ${html}`);
  });
  return `${lines.join("\n")}\n`;
}
