/**
 * A deck's slides changed by hand: one added, copied, removed or put in
 * another place. A deck is one html file the agent wrote, so the change
 * is made on its text: the slides are found where they start and end,
 * and whatever is not a slide being moved or copied stays byte for byte
 * (the head, the styles, the agent's own formatting and comments).
 *
 * The slides are the ones Hark's deck frame turns (lib/artifactView):
 * the sections marked as slides, else the outermost sections. A page
 * whose slides the text and the frame would count differently is not
 * edited at all, rather than edited on a guess.
 */

/** One slide: where its `<section …>` starts and its `</section>` ends. */
export type SlideSpan = { start: number; end: number };
/** The file after a change, and the slide to show next. */
export type DeckChange = { html: string; at: number };

type Attr = { name: string; start: number; end: number; value: string | null };
type Tag = { name: string; start: number; end: number; closing: boolean; attrs: Attr[] };

/** Elements whose inside is text, never tags. */
const RAW = new Set(["script", "style", "textarea", "title"]);

/** The tag that starts at `i` (a `<`), or null when the text there is not one. */
function tagAt(html: string, i: number): Tag | null {
  let j = i + 1;
  const closing = html[j] === "/";
  if (closing) j += 1;
  const nameFrom = j;
  while (j < html.length && /[A-Za-z0-9:-]/.test(html[j])) j += 1;
  if (j === nameFrom || !/[A-Za-z]/.test(html[nameFrom])) return null;
  const name = html.slice(nameFrom, j).toLowerCase();
  const attrs: Attr[] = [];
  for (;;) {
    while (j < html.length && /\s/.test(html[j])) j += 1;
    if (j >= html.length) return null;
    if (html[j] === ">") return { name, start: i, end: j + 1, closing, attrs };
    if (html[j] === "/") {
      j += 1;
      continue;
    }
    const from = j;
    while (j < html.length && !/[\s=>/]/.test(html[j])) j += 1;
    if (j === from) {
      // A stray "=": not a name, stepped over.
      j += 1;
      continue;
    }
    const attr: Attr = { name: html.slice(from, j).toLowerCase(), start: from, end: j, value: null };
    let k = j;
    while (k < html.length && /\s/.test(html[k])) k += 1;
    if (html[k] === "=") {
      k += 1;
      while (k < html.length && /\s/.test(html[k])) k += 1;
      const quote = html[k];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, k + 1);
        if (close < 0) return null;
        attr.value = html.slice(k + 1, close);
        k = close + 1;
      } else {
        const valueFrom = k;
        while (k < html.length && !/[\s>]/.test(html[k])) k += 1;
        attr.value = html.slice(valueFrom, k);
      }
      attr.end = k;
      j = k;
    }
    attrs.push(attr);
  }
}

/** Every tag of the text, in order; comments and the inside of scripts and styles are stepped over. */
function tagsOf(html: string): Tag[] | null {
  const out: Tag[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      if (close < 0) return null;
      i = close + 3;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const close = html.indexOf(">", lt);
      if (close < 0) return null;
      i = close + 1;
      continue;
    }
    const tag = tagAt(html, lt);
    if (!tag) {
      i = lt + 1;
      continue;
    }
    out.push(tag);
    i = tag.end;
    if (!tag.closing && RAW.has(tag.name)) {
      const close = html.toLowerCase().indexOf(`</${tag.name}`, i);
      if (close < 0) return null;
      i = close;
    }
  }
  return out;
}

function marked(tag: Tag): boolean {
  return tag.attrs.some((a) => a.name === "data-slide" || (a.name === "class" && (a.value ?? "").split(/\s+/).includes("slide")));
}

/** How many slides the frame would turn: its own rule, on the parsed page. */
function shownCount(html: string): number {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.querySelectorAll("section.slide, [data-slide]").length || doc.querySelectorAll("body > section").length || doc.querySelectorAll("body > * > section").length;
}

type Found = { spans: SlideSpan[]; opens: Tag[] };

function find(html: string): Found | null {
  const tags = tagsOf(html);
  if (!tags) return null;
  const sections: { open: Tag; end: number; depth: number }[] = [];
  const stack: number[] = [];
  for (const tag of tags) {
    if (tag.name !== "section") continue;
    if (!tag.closing) {
      stack.push(sections.length);
      sections.push({ open: tag, end: -1, depth: stack.length - 1 });
    } else {
      const at = stack.pop();
      if (at == null) return null;
      sections[at].end = tag.end;
    }
  }
  if (stack.length) return null;
  const some = sections.some((s) => marked(s.open));
  const slides = sections.filter((s) => (some ? marked(s.open) : s.depth === 0));
  if (!slides.length) return null;
  // A slide inside a slide cannot be moved apart from it.
  for (let i = 1; i < slides.length; i++) if (slides[i].open.start < slides[i - 1].end) return null;
  if (shownCount(html) !== slides.length) return null;
  return { spans: slides.map((s) => ({ start: s.open.start, end: s.end })), opens: slides.map((s) => s.open) };
}

/** The slides of a deck, in order, or null when the page is not one Hark can change by hand. */
export function deckSlides(html: string): SlideSpan[] | null {
  return find(html)?.spans ?? null;
}

const isIndex = (n: number, count: number) => Number.isInteger(n) && n >= 0 && n < count;
const blank = (s: string) => /^\s*$/.test(s);

/** What sets two slides apart in this file, to set a new one apart the same way. */
function separator(html: string, spans: SlideSpan[], n: number): string {
  const after = n + 1 < spans.length ? html.slice(spans[n].end, spans[n + 1].start) : null;
  const before = n > 0 ? html.slice(spans[n - 1].end, spans[n].start) : null;
  for (const gap of [after, before]) if (gap != null && blank(gap)) return gap;
  if (after != null || before != null) return "";
  const indent = indentOf(html, spans[n].start);
  return indent == null ? "" : `\n${indent}`;
}

/** The blank a slide's line starts with, or null when the slide does not start its line. */
function indentOf(html: string, at: number): string | null {
  const line = html.lastIndexOf("\n", at - 1);
  if (line < 0) return null;
  const lead = html.slice(line + 1, at);
  return blank(lead) ? lead : null;
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A blank slide after slide `after`: its neighbour's class and mark, and a title to write over. */
export function addSlide(html: string, after: number, title: string): DeckChange | null {
  const found = find(html);
  if (!found || !isIndex(after, found.spans.length)) return null;
  const { spans, opens } = found;
  const open = opens[after];
  const dress = open.attrs
    .filter((a) => a.name === "class" || a.name === "data-slide")
    .map((a) => (a.name === "data-slide" ? "data-slide" : html.slice(a.start, a.end)))
    .join(" ");
  const tag = dress ? `<section ${dress}>` : "<section>";
  const heading = `<h2>${escapeText(title)}</h2>`;
  const indent = indentOf(html, spans[after].start);
  const lines = indent != null && html.slice(spans[after].start, spans[after].end).includes("\n");
  const slide = lines ? `${tag}\n${indent}  ${heading}\n${indent}</section>` : `${tag}${heading}</section>`;
  const at = spans[after].end;
  return { html: html.slice(0, at) + separator(html, spans, after) + slide + html.slice(at), at: after + 1 };
}

/** Attributes whose value names another element by its id. */
const POINTS = new Set(["for", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "form", "list", "headers"]);

/** A slide's text as its copy: nothing Hark put on it while showing it, and no id that is already taken. */
function copyOf(html: string, span: SlideSpan): string {
  const text = html.slice(span.start, span.end);
  const taken = new Set<string>();
  for (const tag of tagsOf(html) ?? []) for (const a of tag.attrs) if (a.name === "id" && a.value) taken.add(a.value);
  const tags = (tagsOf(text) ?? []).filter((t) => !t.closing);
  const renamed = new Map<string, string>();
  for (const tag of tags) {
    for (const a of tag.attrs) {
      if (a.name !== "id" || !a.value || renamed.has(a.value)) continue;
      let n = 2;
      while (taken.has(`${a.value}-${n}`)) n += 1;
      renamed.set(a.value, `${a.value}-${n}`);
      taken.add(`${a.value}-${n}`);
    }
  }
  // Edits, last first, so the places before them stay where they were.
  const edits: { start: number; end: number; with: string }[] = [];
  for (const tag of tags) {
    for (const a of tag.attrs) {
      if (a.name.startsWith("data-hark-")) {
        let from = a.start;
        while (from > tag.start && /\s/.test(text[from - 1])) from -= 1;
        edits.push({ start: from, end: a.end, with: "" });
        continue;
      }
      if (a.value == null) continue;
      const value = a.value;
      const raw = text.slice(a.start, a.end);
      const quote = /["']$/.test(raw) ? raw[raw.length - 1] : "";
      const head = raw.slice(0, raw.length - value.length - quote.length);
      const put = (next: string) => edits.push({ start: a.start, end: a.end, with: head + next + quote });
      if (a.name === "id" && renamed.has(a.value)) put(renamed.get(a.value)!);
      else if (a.name === "href" && a.value.startsWith("#") && renamed.has(a.value.slice(1))) put(`#${renamed.get(a.value.slice(1))}`);
      else if (POINTS.has(a.name) && a.value.split(/\s+/).some((v) => renamed.has(v))) put(a.value.split(/(\s+)/).map((v) => renamed.get(v) ?? v).join(""));
    }
  }
  edits.sort((x, y) => y.start - x.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.with + out.slice(e.end);
  return out;
}

/** Slide `n` copied, the copy right after it. */
export function duplicateSlide(html: string, n: number): DeckChange | null {
  const found = find(html);
  if (!found || !isIndex(n, found.spans.length)) return null;
  const at = found.spans[n].end;
  return { html: html.slice(0, at) + separator(html, found.spans, n) + copyOf(html, found.spans[n]) + html.slice(at), at: n + 1 };
}

/** Slide `n` gone, with the blank that set it apart. A deck keeps its last slide. */
export function removeSlide(html: string, n: number): DeckChange | null {
  const found = find(html);
  if (!found || found.spans.length < 2 || !isIndex(n, found.spans.length)) return null;
  const { spans } = found;
  let { start, end } = spans[n];
  if (n > 0 && blank(html.slice(spans[n - 1].end, start))) start = spans[n - 1].end;
  else if (n + 1 < spans.length && blank(html.slice(end, spans[n + 1].start))) end = spans[n + 1].start;
  return { html: html.slice(0, start) + html.slice(end), at: Math.min(n, spans.length - 2) };
}

/** Slide `from` taken to place `to`: the slides change places, what is between them stays. */
export function moveSlide(html: string, from: number, to: number): DeckChange | null {
  const found = find(html);
  if (!found || !isIndex(from, found.spans.length) || !isIndex(to, found.spans.length) || from === to) return null;
  const { spans } = found;
  const order = spans.map((_, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]);
  let out = html.slice(0, spans[0].start);
  order.forEach((slide, place) => {
    out += html.slice(spans[slide].start, spans[slide].end);
    out += place + 1 < spans.length ? html.slice(spans[place].end, spans[place + 1].start) : html.slice(spans[place].end);
  });
  return { html: out, at: to };
}
