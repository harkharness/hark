/**
 * A piece of an html page: the element a person points at to say "this
 * button", "this card". The page's frame says what is under the pointer
 * (its path, its words, the start of its html, its box) and what it
 * says is the page's own text, from a page an agent or a repository
 * wrote. So it is a guard (SECURITY.md): every field is checked for its
 * shape, put on one line, stripped of what cannot be seen, and cut
 * short, before it is shown, kept in a comment or sent to a chat.
 *
 * Pure. The frame's side is `PICK_RUNTIME` in lib/artifactView.
 */
import type { CommentAnchor } from "../types";

export type Box = { x: number; y: number; w: number; h: number };
export type Piece = Box & {
  /** Labels from the outside in (`data-artboard`, `data-part`), then the
   *  tag and its order where the html has none. */
  path: string[];
  text: string | null;
  /** The opening tag, as the file has it. */
  html: string | null;
};

export const MAX_STEPS = 12;
export const MAX_STEP_CHARS = 60;
export const MAX_TEXT_CHARS = 160;
export const MAX_HTML_CHARS = 200;

/** Control characters, and the format characters that hide or reorder text. */
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** One visible line, cut at `max`. */
function line(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(UNSEEN, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

/** Page text ready to sit inside one of Hark's own «quotes»: one visible
 *  line that cannot close the quote it is put in (mirror of `quoted` in
 *  domain::comments). */
export function quotedLine(value: unknown, max: number): string {
  return line(value, max).replace(/«/g, "‹").replace(/»/g, "›");
}

/** No page is larger than this, in any direction. */
const MAX_PX = 1e6;

/** A rectangle the frame measured, on its screen: finite numbers of a
 *  page's size, with a size. It may start off the screen (a piece
 *  scrolled half out of sight); the layer clips what it draws. */
export function boxFrom(value: unknown): Box | null {
  if (!value || typeof value !== "object") return null;
  const b = value as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_PX ? v : null);
  const x = n(b.x);
  const y = n(b.y);
  const w = n(b.w);
  const h = n(b.h);
  if (x == null || y == null || w == null || h == null || w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

/** What the frame said about a piece, as a piece; null when it is not one. */
export function pieceFrom(value: unknown): Piece | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const m = value as Record<string, unknown>;
  if (!Array.isArray(m.path)) return null;
  const box = boxFrom(m.box);
  if (!box) return null;
  const steps = m.path.map((step) => line(step, MAX_STEP_CHARS)).filter(Boolean);
  // Too long to keep whole is not kept: cut short, it would name an
  // element above the one picked.
  const path = steps.length > MAX_STEPS ? [] : steps;
  const html = line(m.html, MAX_HTML_CHARS);
  return { ...box, path, text: line(m.text, MAX_TEXT_CHARS) || null, html: /^<[a-zA-Z]/.test(html) ? html : null };
}

export const piecePath = (path: string[]) => path.join(" › ");

/** The piece as what a comment points at, on the slide or artboard it is on. */
export function pieceAnchor(p: Piece, on: { slide?: number | null; board?: string | null }): Extract<CommentAnchor, { kind: "element" }> {
  return { kind: "element", path: p.path, text: p.text, html: p.html, x: Math.max(0, Math.round(p.x)), y: Math.max(0, Math.round(p.y)), w: Math.round(p.w), h: Math.round(p.h), slide: on.slide ?? null, board: on.board ?? null };
}
