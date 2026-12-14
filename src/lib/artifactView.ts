/**
 * What Hark adds around a page by its kind. A page is content; the
 * viewer is Hark's. A deck is a run of sections and Hark turns the pages
 * (pager, filmstrip, keys, present); a design is a canvas Hark zooms and
 * pans; a document is a reading column. The agent writes none of that.
 */

import { DEFAULT_SCENE_SECONDS, MAX_SCENES, MAX_SCENE_SECONDS, MIN_SCENE_SECONDS, STAGE_H, STAGE_W, withoutPlayer } from "./motion";

/** The stage every deck (and every motion) is written for. */
export { STAGE_H, STAGE_W };

/** The deck brought its own script (a pager, say): Hark leaves it alone
 *  and only gives it the stage. */
export function hasOwnScript(html: string): boolean {
  return /<script[\s>]/i.test(html);
}

/** How many slides: sections marked as slides, else top-level sections. */
export function slideCount(html: string): number {
  const marked = (html.match(/<section[^>]*(class=["'][^"']*\bslide\b|data-slide)/gi) ?? []).length;
  if (marked > 0) return marked;
  return (html.match(/<section[\s>]/gi) ?? []).length;
}

/** Hark's deck runtime: every slide is a stage-sized layer, one shown at
 *  a time; the parent says which through postMessage and hears the count
 *  back. The page's own scripts are left out of the frame and whatever
 *  is not a slide (its pager, a progress strip) is hidden: the pager is
 *  Hark's, always. */
const DECK_RUNTIME = `<style data-hark-deck>
  html, body { margin: 0 !important; width: ${STAGE_W}px; height: ${STAGE_H}px; overflow: hidden !important; }
  [data-hark-slide] { position: absolute !important; inset: 0 !important; width: ${STAGE_W}px !important; height: ${STAGE_H}px !important; min-height: 0 !important; box-sizing: border-box; overflow: hidden; display: none !important; opacity: 1 !important; transform: none !important; visibility: visible !important; transition: none !important; }
  [data-hark-slide][data-hark-active] { display: block !important; }
  [data-hark-hidden] { display: none !important; }
</style>
<script data-hark-deck>
(function () {
  function slides() {
    var marked = Array.prototype.slice.call(document.querySelectorAll('section.slide, [data-slide]'));
    if (marked.length) return marked;
    var top = Array.prototype.slice.call(document.querySelectorAll('body > section'));
    if (top.length) return top;
    return Array.prototype.slice.call(document.querySelectorAll('body > * > section'));
  }
  var all = slides();
  var at = 0;
  // Mark the slides; hide every body child that holds none (the page's
  // own pager, a progress strip) and, inside a container of slides, every
  // child that is not one.
  all.forEach(function (s) { s.setAttribute('data-hark-slide', ''); });
  Array.prototype.forEach.call(document.body.children, function (el) {
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
    var holds = el.hasAttribute('data-hark-slide') || el.querySelector('[data-hark-slide]');
    if (!holds) { el.setAttribute('data-hark-hidden', ''); return; }
    if (!el.hasAttribute('data-hark-slide')) {
      Array.prototype.forEach.call(el.children, function (k) {
        if (!k.hasAttribute('data-hark-slide') && !k.querySelector('[data-hark-slide]') && k.tagName !== 'STYLE') k.setAttribute('data-hark-hidden', '');
      });
    }
  });
  function show(n) {
    if (!all.length) return;
    at = Math.max(0, Math.min(all.length - 1, n));
    all.forEach(function (s, i) { if (i === at) s.setAttribute('data-hark-active', ''); else s.removeAttribute('data-hark-active'); });
    parent.postMessage({ hark: 'slide', at: at, count: all.length }, '*');
  }
  window.addEventListener('message', function (e) {
    var m = e.data || {}; if (m.hark === 'slide') show(m.n);
  });
  window.addEventListener('keydown', function (e) {
    if (document.activeElement && document.activeElement.isContentEditable) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); show(at + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); show(at - 1); }
    if (e.key === 'Escape') parent.postMessage({ hark: 'escape' }, '*');
  });
  show(0);
})();
</script>`;

/** Hark's in-place editor (fase 14.2): a double click on a text element
 *  makes it editable; leaving it (blur, or Enter in a heading) sends the
 *  element's old and new inner html to the parent, which places the
 *  change in the file by its old text. Escape puts the old text back.
 *  The page's own layout is never touched: only words change here. */
const EDIT_RUNTIME = `<style data-hark-edit>
  [data-hark-editing] { outline: 2px solid #6ea8fe !important; outline-offset: 2px; cursor: text; }
</style>
<script data-hark-edit>
(function () {
  var BLOCKS = /^(H1|H2|H3|H4|H5|H6|P|LI|TD|TH|BLOCKQUOTE|FIGCAPTION|LABEL|SPAN|A|STRONG|EM|B|I|SMALL|CODE|PRE|DT|DD|DIV|BUTTON|SUMMARY)$/;
  function target(el) {
    while (el && el !== document.body) {
      if (BLOCKS.test(el.tagName) && el.textContent && el.textContent.trim() && !el.querySelector('section,article,table,ul,ol,img,svg,video,iframe')) return el;
      el = el.parentElement;
    }
    return null;
  }
  var open = null;
  var before = '';
  var outerBefore = '';
  function close(keep) {
    if (!open) return;
    var el = open; open = null;
    // Removed, not set to false: the attribute would ride into the file.
    el.removeAttribute('contenteditable');
    el.removeAttribute('data-hark-editing');
    var after = el.innerHTML;
    if (!keep) { el.innerHTML = before; return; }
    // The whole element first (a word repeated in <title> is still one
    // h1), the words alone as the fallback.
    if (after !== before) parent.postMessage({ hark: 'edit', before: outerBefore, after: el.outerHTML, inner: { before: before, after: after } }, '*');
  }
  document.addEventListener('dblclick', function (e) {
    var el = target(e.target);
    if (!el || open === el) return;
    close(true);
    open = el; before = el.innerHTML; outerBefore = el.outerHTML;
    el.contentEditable = 'true';
    el.setAttribute('data-hark-editing', '');
    el.focus();
    var sel = window.getSelection(); if (sel) { sel.removeAllRanges(); var r = document.createRange(); r.selectNodeContents(el); sel.addRange(r); }
  });
  document.addEventListener('keydown', function (e) {
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
    if (e.key === 'Enter' && !e.shiftKey && /^H[1-6]$/.test(open.tagName)) { e.preventDefault(); close(true); }
  }, true);
  document.addEventListener('focusout', function () { setTimeout(function () { if (open && document.activeElement !== open) close(true); }, 0); });
  // The window asks what sits at a point (a mark was drawn there): the
  // element's words come back, so the anchor can name them.
  window.addEventListener('message', function (e) {
    var m = e.data || {};
    if (m.hark !== 'probe') return;
    var el = document.elementFromPoint(m.x, m.y);
    while (el && el !== document.body && !(el.innerText && el.innerText.trim())) el = el.parentElement;
    var text = el && el !== document.body ? (el.innerText || '').trim().slice(0, 160) : '';
    parent.postMessage({ hark: 'probe', id: m.id, text: text, tag: el ? el.tagName : '' }, '*');
  });
  // A passage selected while not editing: a comment may anchor to it.
  document.addEventListener('mouseup', function () {
    if (open) return;
    var s = window.getSelection();
    var text = s ? s.toString().trim() : '';
    if (text) parent.postMessage({ hark: 'quote', text: text.slice(0, 500) }, '*');
  });
})();
</script>`;

/** Hark's piece picker: the window asks what element sits at a point
 *  (`pick`, and `up` parents above it) or where a piece it knew is now
 *  (`locate`: by its path first, then by its words), and the frame
 *  answers with text and measures. Nothing the frame says is acted on:
 *  the window reads it as data (lib/piece). A piece's path is the labels
 *  on the way to it, from the outside in (`data-artboard`, `data-part`),
 *  and under the innermost label the tag and its order (`button[1]`). */
const PICK_RUNTIME = `<script data-hark-pick>
(function () {
  function clean(s, n) { return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().slice(0, n); }
  function label(el) { var l = el.getAttribute('data-part') || el.getAttribute('data-artboard'); return l ? clean(l, 60) : ''; }
  function nth(el) { var i = 1, s = el; while ((s = s.previousElementSibling)) if (s.tagName === el.tagName) i++; return el.tagName.toLowerCase() + '[' + i + ']'; }
  function path(el) {
    var named = [], tail = [], below = true, cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      var l = label(cur);
      if (l) { named.unshift(l); below = false; } else if (below) tail.unshift(nth(cur));
      cur = cur.parentElement;
    }
    var all = named.concat(tail);
    return all.length > 12 ? [] : all;
  }
  function box(el) { var r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  function describe(el) {
    var open = el.outerHTML || '', gt = open.indexOf('>');
    return { path: path(el), text: clean(el.innerText, 160), html: clean(gt >= 0 ? open.slice(0, gt + 1).replace(/\\sdata-hark-[a-z-]+(="[^"]*")?/g, '') : '', 200), box: box(el) };
  }
  function step(cur, seg) {
    var m = /^([a-z][a-z0-9-]*)\\[(\\d+)\\]$/.exec(seg);
    if (m) { var n = 0; for (var k = cur.firstElementChild; k; k = k.nextElementSibling) if (k.tagName.toLowerCase() === m[1] && ++n === Number(m[2])) return k; return null; }
    var all = cur.querySelectorAll('[data-part],[data-artboard]');
    for (var i = 0; i < all.length; i++) if (label(all[i]) === seg) return all[i];
    return null;
  }
  function byPath(p) { var cur = document.body; for (var i = 0; i < p.length && cur; i++) cur = step(cur, String(p[i])); return cur === document.body ? null : cur; }
  function byText(t) {
    if (!t) return null;
    var hit = null, all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) { var el = all[i]; if (el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && clean(el.innerText, 160) === t) hit = el; }
    return hit;
  }
  function seen(el) { if (!el) return null; var b = box(el); return b.w > 0 && b.h > 0 ? b : null; }
  // Where the page is scrolled to: what the window drew over it moves along.
  function view() { parent.postMessage({ hark: 'view', sx: window.scrollX, sy: window.scrollY }, '*'); }
  var telling = false;
  function tell() { if (telling) return; telling = true; requestAnimationFrame(function () { telling = false; view(); }); }
  window.addEventListener('scroll', tell, true);
  window.addEventListener('resize', tell);
  window.addEventListener('message', function (e) {
    var m = e.data || {};
    if (m.hark === 'view') view();
    // The window's layer is over the page while a piece is picked: it hands the wheel down.
    if (m.hark === 'scroll') window.scrollBy(Number(m.dx) || 0, Number(m.dy) || 0);
    if (m.hark === 'pick') {
      var el = document.elementFromPoint(m.x, m.y), up = Number(m.up) || 0;
      if (!el || el === document.documentElement || el === document.body) { parent.postMessage({ hark: 'pick', id: m.id, piece: null }, '*'); return; }
      while (up-- > 0 && el.parentElement && el.parentElement !== document.body) el = el.parentElement;
      parent.postMessage({ hark: 'pick', id: m.id, piece: describe(el) }, '*');
    }
    if (m.hark === 'locate') {
      var p = Array.isArray(m.path) ? m.path : [];
      var found = p.length ? seen(byPath(p)) : null, by = found ? 'path' : null;
      if (!found) { found = seen(byText(typeof m.text === 'string' ? clean(m.text, 160) : '')); by = found ? 'text' : null; }
      parent.postMessage({ hark: 'locate', id: m.id, box: found, by: by }, '*');
    }
  });
  view();
})();
</script>`;

/** Hark's motion player. A motion page is scenes (`section[data-scene]`,
 *  each with its seconds) and css animation; it brings no player. This
 *  shows one scene at a time and keeps the time: putting a scene on
 *  screen starts its css animations over, and they are then held and
 *  placed where the time is (`currentTime`), or let run while playing.
 *  The window says what to do (`play`, `pause`, `seek`, `scene`) and
 *  hears where the video is. The page's own scripts never run here. */
const MOTION_RUNTIME = `<style data-hark-motion>
  html, body { margin: 0 !important; padding: 0 !important; width: ${STAGE_W}px; max-width: none !important; height: ${STAGE_H}px; overflow: hidden !important; }
  [data-hark-scene] { position: absolute !important; inset: 0 !important; width: ${STAGE_W}px !important; height: ${STAGE_H}px !important; min-height: 0 !important; margin: 0 !important; box-sizing: border-box; overflow: hidden; }
  [data-hark-scene]:not([data-hark-active]), [data-hark-hidden] { display: none !important; }
</style>
<script data-hark-motion>
(function () {
  var all = Array.prototype.slice.call(document.querySelectorAll('section[data-scene]')).slice(0, ${MAX_SCENES});
  function secs(el) { var n = parseFloat(String(el.getAttribute('data-duration') || '').replace(',', '.')); if (!isFinite(n) || n <= 0) n = ${DEFAULT_SCENE_SECONDS}; return Math.min(${MAX_SCENE_SECONDS}, Math.max(${MIN_SCENE_SECONDS}, n)); }
  var dur = all.map(secs), start = [], total = 0;
  dur.forEach(function (d) { start.push(total); total += d; });
  all.forEach(function (s) { s.setAttribute('data-hark-scene', ''); });
  // Whatever is not a scene (a pager the page brought, a caption bar) is out of the way.
  Array.prototype.forEach.call(document.body.children, function (el) {
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
    if (!el.hasAttribute('data-hark-scene') && !el.querySelector('[data-hark-scene]')) el.setAttribute('data-hark-hidden', '');
  });
  var t = 0, at = 0, playing = false, loop = false, last = 0, told = 0, live = [];
  function sceneOf(time) { for (var i = all.length - 1; i > 0; i--) if (time >= start[i]) return i; return 0; }
  function tell() { told = Date.now(); parent.postMessage({ hark: 'motion', t: t, total: total, scene: at, count: all.length, playing: playing }, '*'); }
  function place() {
    if (!all.length) return;
    var i = sceneOf(t), el = all[i];
    all.forEach(function (s) { s.removeAttribute('data-hark-active'); });
    void document.body.offsetWidth;
    el.setAttribute('data-hark-active', '');
    void el.offsetWidth;
    at = i;
    var ms = Math.max(0, (t - start[i]) * 1000);
    live = document.getAnimations ? document.getAnimations().filter(function (a) { var on = a.effect && a.effect.target; return !!on && el.contains(on); }) : [];
    live.forEach(function (a) {
      try {
        a.pause(); a.currentTime = ms;
        // One that has already ended is left at its end: played, it would start over.
        if (playing && ms < a.effect.getComputedTiming().endTime) a.play();
      } catch (e) {}
    });
  }
  function stop() { playing = false; live.forEach(function (a) { try { if (a.playState === 'running') a.pause(); } catch (e) {} }); }
  function frame(now) {
    if (!playing) return;
    t += Math.max(0, now - last) / 1000; last = now;
    if (t >= total) {
      if (loop && total > 0) { t = 0; place(); }
      else { t = total; stop(); tell(); return; }
    } else if (sceneOf(t) !== at) place();
    if (Date.now() - told > 120) tell();
    requestAnimationFrame(frame);
  }
  function play() {
    if (playing || !all.length) return;
    if (t >= total) t = 0;
    playing = true; place(); last = performance.now(); requestAnimationFrame(frame);
  }
  function seek(time) { t = Math.max(0, Math.min(total, Number(time) || 0)); place(); last = performance.now(); }
  window.addEventListener('message', function (e) {
    var m = e.data || {};
    if (m.hark !== 'motion' || typeof m.do !== 'string') return;
    if (typeof m.loop === 'boolean') loop = m.loop;
    if (m.do === 'play') play();
    if (m.do === 'pause') stop();
    if (m.do === 'seek') seek(m.t);
    if (m.do === 'scene') seek(start[Math.max(0, Math.min(all.length - 1, Math.floor(Number(m.n)) || 0))] || 0);
    tell();
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === ' ') { e.preventDefault(); if (playing) stop(); else play(); tell(); }
    if (e.key === 'Escape') parent.postMessage({ hark: 'escape' }, '*');
  });
  place(); tell();
})();
</script>`;

/**
 * A page with Hark's script as the only script that runs. The page's own
 * `<script>` blocks are taken out, and a rule placed before anything the
 * page says (Content-Security-Policy, by nonce) refuses what is left of
 * it: inline handlers (`onclick`), `javascript:` links, a script tag a
 * broken page managed to keep. Hark's script carries the nonce.
 *
 * This is what lets a piece be picked on a page whose scripts are off:
 * the frame must run *a* script to answer, and it must not be the
 * page's. The rule goes after the doctype (before it, the page would
 * fall into quirks mode and be drawn differently).
 */
export function guardedDocument(html: string, runtime: string, nonce: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(nonce)) throw new Error("guardedDocument: a nonce is letters, digits, - and _");
  const rule = `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'; object-src 'none'">`;
  const clean = withoutScripts(html);
  const mine = runtime.replace(/<script(?=[\s>])/g, `<script nonce="${nonce}"`);
  const first = /<head(\s[^>]*)?>/i.exec(clean) ?? /<html(\s[^>]*)?>/i.exec(clean) ?? /^\s*<!doctype[^>]*>/i.exec(clean);
  const at = first ? first.index + first[0].length : 0;
  const ruled = clean.slice(0, at) + rule + clean.slice(at);
  const end = ruled.search(/<\/body>/i);
  return end >= 0 ? ruled.slice(0, end) + mine + ruled.slice(end) : ruled + mine;
}

/** What each viewer loads to let a piece be picked with the page's scripts off. */
export const pickDocument = (html: string, nonce: string) => guardedDocument(html, PICK_RUNTIME, nonce);
export const pickCanvasDocument = (html: string, nonce: string) => guardedDocument(html, PICK_RUNTIME + WHEEL_RUNTIME, nonce);
export const pickDeckDocument = (html: string, nonce: string) => guardedDocument(html, DECK_RUNTIME + PICK_RUNTIME, nonce);

/** What a motion's frame loads: the page with its own scripts out (and
 *  the player an export may have left in it), and Hark's player as the
 *  only script that runs. Always guarded: a motion plays with the page's
 *  scripts off, whatever the scripts switch says. */
export const motionDocument = (html: string, nonce: string) => guardedDocument(withoutPlayer(html), MOTION_RUNTIME, nonce);

/** The document a frame loads when the person may edit words in place:
 *  the page with Hark's edit runtime at the end of the body. */
export function editableDocument(html: string): string {
  const at = html.search(/<\/body>/i);
  const runtime = EDIT_RUNTIME + PICK_RUNTIME;
  if (at >= 0) return html.slice(0, at) + runtime + html.slice(at);
  return html + runtime;
}

/** Over a frame the wheel belongs to the frame: the window never hears
 *  it. A design is not scrolled, it is walked, so its frame hands every
 *  wheel up with where the pointer was, and the canvas moves or zooms. */
const WHEEL_RUNTIME = `<script data-hark-wheel>
(function () {
  window.addEventListener('wheel', function (e) {
    e.preventDefault();
    parent.postMessage({ hark: 'wheel', dx: e.deltaX, dy: e.deltaY, zoom: e.ctrlKey || e.metaKey, x: e.clientX, y: e.clientY }, '*');
  }, { passive: false });
})();
</script>`;

/** The document a design's sheet loads with scripts on: editable in
 *  place, and walked by the canvas even with the pointer on the page. A
 *  document or a deck never gets this: a document scrolls by itself. */
export function canvasDocument(html: string): string {
  const at = html.search(/<\/body>/i);
  const runtime = EDIT_RUNTIME + WHEEL_RUNTIME + PICK_RUNTIME;
  if (at >= 0) return html.slice(0, at) + runtime + html.slice(at);
  return html + runtime;
}

/** The file after one in-place edit: `before` (the element's old inner
 *  html) must sit in the file exactly once, or the edit is refused (null)
 *  rather than placed on a guess. */
export function applyTextEdit(file: string, candidates: { before: string; after: string }[]): string | null {
  for (const { before, after } of candidates) {
    if (!before || before === after) continue;
    const first = file.indexOf(before);
    if (first < 0 || file.indexOf(before, first + 1) >= 0) continue;
    return file.slice(0, first) + after + file.slice(first + before.length);
  }
  return null;
}

/** The page's own <script> blocks, gone: in the deck frame only Hark's
 *  runtime runs. The file is untouched (artifactStripPager does that). */
export function withoutScripts(html: string): string {
  return html.replace(/<script[\s>][\s\S]*?<\/script>/gi, "");
}

/** The document the deck frame loads: the page without its scripts, with
 *  Hark's runtime at the end of the body (the slides exist by then). */
export function deckDocument(html: string): string {
  const clean = withoutScripts(html);
  const runtime = DECK_RUNTIME + EDIT_RUNTIME + PICK_RUNTIME;
  const at = clean.search(/<\/body>/i);
  if (at >= 0) return clean.slice(0, at) + runtime + clean.slice(at);
  return clean + runtime;
}

/** The text of every inline script Hark puts in a frame. The window's
 *  policy names each by its hash (lib/frameCsp.test keeps them in step):
 *  a frame inherits that policy, and nothing else inline runs under it. */
export function frameScripts(): string[] {
  const all = DECK_RUNTIME + EDIT_RUNTIME + WHEEL_RUNTIME + PICK_RUNTIME + MOTION_RUNTIME;
  return [...all.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

/** A design says its size with <meta name="hark-canvas" content="WxH">. */
export function canvasSize(html: string): { w: number; h: number } {
  const m = html.match(/<meta[^>]+name=["']hark-canvas["'][^>]*content=["']\s*(\d+)\s*[x×]\s*(\d+)\s*["']/i);
  if (m) return { w: Number(m[1]), h: Number(m[2]) };
  return { w: 1440, h: 900 };
}

export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2];

/** The zoom at which the whole canvas is on screen, never past 1:1. */
export function fitZoom(roomW: number, roomH: number, w: number, h: number): number {
  const z = Math.min(roomW / w, roomH / h, 1);
  return Math.max(0.05, Number.isFinite(z) ? z : 0.05);
}
