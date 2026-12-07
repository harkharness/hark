/**
 * The artboards of a design. A design was one html, one sheet: three
 * screens of a flow were three pages, or one tall page nobody could take
 * in. Now a design may mark its sections (`data-artboard="Name"`, with
 * `data-size="390x844"` when one is not the design's own size) and Hark
 * lays them out on the canvas as separate sheets, each by its name.
 *
 * It stays one file that opens in any browser and versions as text
 * (design/artefatos-de-perto, decision D2). A design with no marked
 * section is one sheet, as before. Pure: the html in, what to draw out.
 */
import { canvasSize } from "./artifactView";

export type Artboard = { name: string; w: number; h: number; todo: boolean };

/** A comment, or a tag with its attributes. Text is neither, so the words
 *  "data-artboard" in a paragraph are not an artboard. */
const TAG = /<!--[\s\S]*?-->|<([a-zA-Z][\w-]*)\b([^<>]*)>/g;
const MARK = /(^|\s)data-artboard(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?(?=\s|$)/;
const SIZE = /(?:^|\s)data-size\s*=\s*["']?\s*(\d+)\s*[x×]\s*(\d+)/;
/** A part the agent laid out and has not made yet (the recipes' protocol:
 *  the skeleton first, each part marked until it is written). */
const TODO = /(?:^|\s)data-todo(?=\s|=|\/|$)/;

/** The marked tags, with where each one's `data-artboard` sits in the html. */
function marked(html: string): { attrs: string; at: number; name: string }[] {
  const out: { attrs: string; at: number; name: string }[] = [];
  for (const m of html.matchAll(TAG)) {
    const attrs = m[2];
    if (m[1] == null || attrs == null) continue;
    const hit = MARK.exec(attrs);
    if (!hit) continue;
    const name = (hit[2] ?? "").replace(/^["']|["']$/g, "").trim();
    // The tag's start, the tag name, then into the attributes.
    const at = m.index + 1 + m[1].length + hit.index + hit[1].length;
    out.push({ attrs, at, name });
  }
  return out;
}

export function artboards(html: string): Artboard[] {
  const fallback = canvasSize(html);
  return marked(html).map(({ attrs, name }, i) => {
    const size = SIZE.exec(attrs);
    return { name: name || String(i + 1), w: size ? Number(size[1]) : fallback.w, h: size ? Number(size[2]) : fallback.h, todo: TODO.test(attrs) };
  });
}

/** How many parts of an html page are still marked as to do. */
export function todoParts(html: string): number {
  let n = 0;
  for (const m of html.matchAll(TAG)) if (m[1] != null && m[2] != null && TODO.test(m[2])) n += 1;
  return n;
}

/** A part to do looks like one: a dashed box, dimmed, so a skeleton reads
 *  as a skeleton and not as a page that came out empty. */
const TODO_STYLE = `<style data-hark-todo>[data-todo]{outline:2px dashed rgba(128,134,150,.55)!important;outline-offset:-2px;border-radius:10px;opacity:.6;min-height:72px}</style>`;

/** The page with its parts to do drawn as to do. A page with none is not
 *  touched, so a finished page is the file as written. */
export function withTodoStyle(html: string): string {
  if (todoParts(html) === 0) return html;
  const head = html.search(/<\/head>/i);
  return head >= 0 ? html.slice(0, head) + TODO_STYLE + html.slice(head) : TODO_STYLE + html;
}

/** Hides every artboard but the one marked as on, and takes the page's
 *  own margins and scroll out of the way: the sheet is the artboard. */
const ONLY_ONE = `<style data-hark-artboard>[data-artboard]:not([data-hark-on]){display:none!important}html,body{margin:0!important;overflow:hidden!important}[data-artboard][data-hark-on]{margin:0!important}</style>`;

/** The page as one artboard's sheet loads it: the same html, style and
 *  all, with only that artboard showing. No script: it works in a frame
 *  that runs none. */
export function artboardDocument(html: string, index: number): string {
  const hit = marked(html)[index];
  if (!hit) return html;
  const on = `${html.slice(0, hit.at)}data-hark-on ${html.slice(hit.at)}`;
  const head = on.search(/<\/head>/i);
  return head >= 0 ? on.slice(0, head) + ONLY_ONE + on.slice(head) : ONLY_ONE + on;
}

/** Where each artboard goes on the board: rows, left to right, a gap
 *  between them, a row as tall as its tallest. A few sit in one row; many
 *  make a near square, so the whole board fits a screen. */
export function layoutArtboards(list: Pick<Artboard, "w" | "h">[], opts: { gap?: number; perRow?: number } = {}): { boxes: { x: number; y: number; w: number; h: number }[]; w: number; h: number } {
  const gap = opts.gap ?? 120;
  const perRow = opts.perRow ?? (list.length <= 4 ? Math.max(1, list.length) : Math.ceil(Math.sqrt(list.length)));
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  let w = 0;
  list.forEach((a, i) => {
    if (i > 0 && i % perRow === 0) {
      y += rowH + gap;
      x = 0;
      rowH = 0;
    }
    boxes.push({ x, y, w: a.w, h: a.h });
    w = Math.max(w, x + a.w);
    x += a.w + gap;
    rowH = Math.max(rowH, a.h);
  });
  return { boxes, w, h: list.length ? y + rowH : 0 };
}
