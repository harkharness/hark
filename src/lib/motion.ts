/**
 * A motion page read as what it is: a short video made of scenes. The
 * file is one html, each scene a `<section data-scene="Name"
 * data-duration="5">` with its animation in css, and it brings no
 * player: Hark plays it (the frame's runtime lives in lib/artifactView,
 * with the other scripts Hark puts in a page's frame).
 *
 * Pure: the html in, the timeline out. The frame's runtime reads the
 * same marks from the DOM, and lib/motion.test holds the two together.
 */

/** The stage a motion is drawn for: the deck's (lib/artifactView), which
 *  reads this file and not the other way round. */
export const STAGE_W = 1280;
export const STAGE_H = 720;

export type Scene = { name: string; seconds: number; todo: boolean };

/** A scene with no length of its own (or one that is not a number) takes this. */
export const DEFAULT_SCENE_SECONDS = 5;
export const MIN_SCENE_SECONDS = 0.5;
export const MAX_SCENE_SECONDS = 120;
/** More sections than this are not scenes of one short video. */
export const MAX_SCENES = 60;
const MAX_NAME_CHARS = 60;

/** A comment, or a tag with its attributes: the words "data-scene" in a
 *  paragraph are not a scene. */
const TAG = /<!--[\s\S]*?-->|<([a-zA-Z][\w-]*)\b([^<>]*)>/g;
const MARK = /(?:^|\s)data-scene(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?(?=\s|\/|$)/;
const DURATION = /(?:^|\s)data-duration\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/;
const TODO = /(?:^|\s)data-todo(?=\s|=|\/|$)/;

const unquote = (s: string | undefined) => (s ?? "").replace(/^["']|["']$/g, "");
const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">" };
const decode = (s: string) => s.replace(/&(?:amp|quot|#39|apos|lt|gt);/g, (e) => ENTITIES[e] ?? e);

/** A scene's length as the page wrote it: seconds, a comma or a point for
 *  the decimals, held to the bounds. */
export function sceneSeconds(raw: string | null | undefined): number {
  const n = Number.parseFloat(String(raw ?? "").trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_SCENE_SECONDS;
  return Math.min(MAX_SCENE_SECONDS, Math.max(MIN_SCENE_SECONDS, n));
}

/** The scenes of a page, in the file's order. */
export function scenes(html: string): Scene[] {
  const out: Scene[] = [];
  for (const m of html.matchAll(TAG)) {
    const attrs = m[2];
    if (m[1] == null || attrs == null || m[1].toLowerCase() !== "section") continue;
    const hit = MARK.exec(attrs);
    if (!hit) continue;
    const name = decode(unquote(hit[1])).split(/\s+/).join(" ").trim().slice(0, MAX_NAME_CHARS);
    out.push({ name, seconds: sceneSeconds(unquote(DURATION.exec(attrs)?.[1])), todo: TODO.test(attrs) });
    if (out.length === MAX_SCENES) break;
  }
  return out;
}

export const totalSeconds = (all: Scene[]): number => all.reduce((sum, s) => sum + s.seconds, 0);

/** When scene `i` starts, in seconds from the start of the video. */
export const sceneStart = (all: Scene[], i: number): number => totalSeconds(all.slice(0, Math.max(0, i)));

/** The scene a time falls in, and how far into it. The very end is the
 *  last scene played through; a time off the ends is held to them. */
export function sceneAt(all: Scene[], time: number): { i: number; within: number } {
  if (all.length === 0 || !Number.isFinite(time) || time <= 0) return { i: 0, within: 0 };
  let start = 0;
  for (let i = 0; i < all.length; i += 1) {
    const end = start + all[i].seconds;
    if (time < end) return { i, within: time - start };
    start = end;
  }
  return { i: all.length - 1, within: all[all.length - 1].seconds };
}

/** `0:11`: a time of the video, whole seconds. */
export function clock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** `5s`, `5.5s`: a scene's length on the strip. */
export const secondsLabel = (seconds: number): string => `${seconds.toLocaleString(undefined, { maximumFractionDigits: 1 })}s`;

/** The player an exported motion carries: the scenes in order, over and
 *  over, the stage fitted to the window, a click to hold and to go on.
 *  Nothing else: no keys, no network, nothing of Hark's. It never runs in
 *  Hark's own viewer (`withoutPlayer`), which has the real one. */
const PLAYER_STYLE = `<style data-hark-player>
  html { height: 100%; background: #000; }
  body { margin: 0 !important; position: fixed !important; left: 50%; top: 50%; width: ${STAGE_W}px; height: ${STAGE_H}px; overflow: hidden !important; transform-origin: center center; }
  section[data-scene] { position: absolute !important; inset: 0 !important; width: ${STAGE_W}px !important; height: ${STAGE_H}px !important; min-height: 0 !important; margin: 0 !important; box-sizing: border-box; overflow: hidden; }
  section[data-scene]:not([data-hark-active]) { display: none !important; }
  [data-hark-bar] { position: absolute; left: 0; bottom: 0; height: 3px; width: 0; background: rgba(255, 255, 255, .7); z-index: 2147483647; pointer-events: none; }
</style>`;
const PLAYER_SCRIPT = `<script data-hark-player>
(function () {
  var all = Array.prototype.slice.call(document.querySelectorAll('section[data-scene]')).slice(0, ${MAX_SCENES});
  if (!all.length) return;
  function secs(el) { var n = parseFloat(String(el.getAttribute('data-duration') || '').replace(',', '.')); if (!isFinite(n) || n <= 0) n = ${DEFAULT_SCENE_SECONDS}; return Math.min(${MAX_SCENE_SECONDS}, Math.max(${MIN_SCENE_SECONDS}, n)); }
  var dur = all.map(secs), total = dur.reduce(function (a, b) { return a + b; }, 0);
  var at = 0, into = 0, done = 0, held = false, last = 0;
  var bar = document.createElement('div'); bar.setAttribute('data-hark-bar', ''); document.body.appendChild(bar);
  function fit() { document.body.style.transform = 'translate(-50%, -50%) scale(' + Math.min(window.innerWidth / ${STAGE_W}, window.innerHeight / ${STAGE_H}) + ')'; }
  function show(i) {
    if (i >= all.length) { i = 0; done = 0; }
    at = i; into = 0;
    all.forEach(function (s) { s.removeAttribute('data-hark-active'); });
    void document.body.offsetWidth;
    all[at].setAttribute('data-hark-active', '');
  }
  function hold(on) {
    held = on;
    if (!document.getAnimations) return;
    document.getAnimations().forEach(function (a) { try { if (on && a.playState === 'running') a.pause(); if (!on && a.playState === 'paused') a.play(); } catch (e) {} });
  }
  function tick(now) {
    if (!held) {
      into += Math.max(0, now - last) / 1000;
      if (into >= dur[at]) { done += dur[at]; show(at + 1); }
      bar.style.width = (total > 0 ? Math.min(100, (done + into) / total * 100) : 0) + '%';
    }
    last = now;
    requestAnimationFrame(tick);
  }
  document.addEventListener('click', function () { hold(!held); });
  window.addEventListener('resize', fit);
  fit(); show(0); last = performance.now(); requestAnimationFrame(tick);
})();
</script>`;

/** A page without the player an export put in it. */
export function withoutPlayer(html: string): string {
  return html.replace(/<style data-hark-player>[\s\S]*?<\/style>/g, "").replace(/<script data-hark-player>[\s\S]*?<\/script>/g, "");
}

/** The page as a file that plays by itself in any browser: the same
 *  html, with the small player at the end of the body. */
export function playableDocument(html: string): string {
  const page = withoutPlayer(html);
  const player = PLAYER_STYLE + PLAYER_SCRIPT;
  const at = page.search(/<\/body>/i);
  return at >= 0 ? page.slice(0, at) + player + page.slice(at) : page + player;
}
