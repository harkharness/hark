// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { MAX_SCENES, clock, playableDocument, sceneAt, sceneSeconds, sceneStart, scenes, secondsLabel, totalSeconds, withoutPlayer } from "./motion";
import { frameScripts, motionDocument } from "./artifactView";

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Launch 0.12</title>
<meta name="hark-kind" content="motion">
<style>.in { animation: in .8s both; } @keyframes in { from { opacity: 0 } to { opacity: 1 } }</style>
</head><body>
<!-- <section data-scene="Not one" data-duration="9"></section> -->
<section data-scene="A thousand URLs" data-duration="5"><h1 class="in">A thousand URLs</h1></section>
<section data-duration="5.5" data-scene='It all fits'><p>data-scene="in the words" is not a scene</p></section>
<section data-scene="Tom &amp; Ana" data-duration="6" data-todo></section>
<section data-scene data-duration="soon"></section>
<div data-scene="A div is not a scene" data-duration="3"></div>
</body></html>`;

describe("a motion page read as scenes", () => {
  it("lists its scenes in the file's order, with name, seconds and what is still to do", () => {
    expect(scenes(PAGE)).toEqual([
      { name: "A thousand URLs", seconds: 5, todo: false },
      { name: "It all fits", seconds: 5.5, todo: false },
      { name: "Tom & Ana", seconds: 6, todo: true },
      { name: "", seconds: 5, todo: false },
    ]);
    expect(scenes("<p>no scenes</p>")).toEqual([]);
  });

  it("reads a scene's seconds within bounds, and takes five when the page says nothing it can use", () => {
    expect(sceneSeconds("4")).toBe(4);
    expect(sceneSeconds(" 5,5 ")).toBe(5.5);
    expect(sceneSeconds("0.1")).toBe(0.5);
    expect(sceneSeconds("9000")).toBe(120);
    for (const bad of [null, undefined, "", "soon", "-3", "0", "NaN", "Infinity"]) expect(sceneSeconds(bad)).toBe(5);
  });

  it("never lists more scenes than the strip can hold", () => {
    const many = Array.from({ length: MAX_SCENES + 20 }, (_, i) => `<section data-scene="s${i}" data-duration="1"></section>`).join("");
    expect(scenes(many).length).toBe(MAX_SCENES);
  });

  it("knows the whole length, where a scene starts and which scene a time falls in", () => {
    const all = scenes(PAGE);
    expect(totalSeconds(all)).toBe(21.5);
    expect([0, 1, 2, 3].map((i) => sceneStart(all, i))).toEqual([0, 5, 10.5, 16.5]);
    expect(sceneAt(all, 0)).toEqual({ i: 0, within: 0 });
    expect(sceneAt(all, 4.99).i).toBe(0);
    expect(sceneAt(all, 5)).toEqual({ i: 1, within: 0 });
    expect(sceneAt(all, 11)).toEqual({ i: 2, within: 0.5 });
    // The end is the last scene, played through; past it and before the start are held to the ends.
    expect(sceneAt(all, 21.5)).toEqual({ i: 3, within: 5 });
    expect(sceneAt(all, 99)).toEqual({ i: 3, within: 5 });
    expect(sceneAt(all, -2)).toEqual({ i: 0, within: 0 });
    expect(sceneAt(all, Number.NaN)).toEqual({ i: 0, within: 0 });
    expect(sceneAt([], 3)).toEqual({ i: 0, within: 0 });
  });

  it("writes a time as a clock and a length as seconds", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(11.9)).toBe("0:11");
    expect(clock(30)).toBe("0:30");
    expect(clock(75)).toBe("1:15");
    expect(clock(-4)).toBe("0:00");
    expect(clock(Number.NaN)).toBe("0:00");
    expect(secondsLabel(5)).toBe("5s");
    expect(secondsLabel(5.5)).toBe(`${(5.5).toLocaleString(undefined, { maximumFractionDigits: 1 })}s`);
  });
});

describe("a motion exported to play by itself", () => {
  it("carries a small player at the end of the page, once", () => {
    const out = playableDocument(PAGE);
    expect(out.match(/<script data-hark-player>/g)?.length).toBe(1);
    expect(out.match(/<style data-hark-player>/g)?.length).toBe(1);
    expect(out.indexOf("<script data-hark-player>")).toBeGreaterThan(out.lastIndexOf("</section>"));
    expect(out.indexOf("<script data-hark-player>")).toBeLessThan(out.indexOf("</body>"));
    // The page itself is all there, word for word.
    expect(withoutPlayer(out)).toBe(PAGE);
    // Exported again, it is the same file: the player is not stacked.
    expect(playableDocument(out)).toBe(out);
    // A page with no body still gets it.
    expect(playableDocument('<section data-scene="x"></section>')).toContain("<script data-hark-player>");
  });

  it("is not what Hark's own viewer loads: the exported player is left out there", () => {
    const loaded = motionDocument(playableDocument(PAGE), "abc123");
    expect(loaded).not.toContain("data-hark-player");
    expect(loaded).toContain('<script nonce="abc123" data-hark-motion>');
  });
});

/** Hark's player as the frame runs it, in a page made for the test. */
describe("the player a motion's frame runs", () => {
  const runtime = frameScripts().find((s) => s.includes("hark: 'motion'"));
  type Said = { hark: string; t: number; total: number; scene: number; count: number; playing: boolean };
  const heard: Said[] = [];
  const listen = (e: MessageEvent) => {
    const m = e.data as Said | null;
    if (m && m.hark === "motion" && typeof m.total === "number") heard.push(m);
  };
  // In turns of the loop and not in milliseconds: a word to the frame and its
  // answer are two timers of jsdom, one after the other, and on a busy machine
  // a wait counted on the clock can end between the two.
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const say = async (m: Record<string, unknown>) => {
    window.postMessage({ hark: "motion", ...m }, "*");
    await settle();
  };
  const active = () => [...document.querySelectorAll("section")].map((s) => s.hasAttribute("data-hark-active"));
  const install = async () => {
    document.body.innerHTML = `
      <section data-scene="One" data-duration="5"><h1>One</h1></section>
      <section data-scene="Two" data-duration="5,5"><h1>Two</h1></section>
      <section data-scene="Three" data-duration="nope"><h1>Three</h1></section>
      <nav>the page's own pager</nav>`;
    heard.length = 0;
    window.addEventListener("message", listen);
    (0, eval)(runtime!);
    await settle();
  };
  afterEach(() => {
    window.removeEventListener("message", listen);
    document.body.innerHTML = "";
  });

  it("is one of the scripts the window's policy lets in", () => {
    expect(runtime).toBeTruthy();
  });

  it("shows the first scene alone, hides what is not a scene, and says how long the whole is", async () => {
    await install();
    expect(active()).toEqual([true, false, false]);
    expect(document.querySelector("nav")!.hasAttribute("data-hark-hidden")).toBe(true);
    const last = heard[heard.length - 1];
    expect(last).toMatchObject({ t: 0, scene: 0, count: 3, playing: false });
    // The frame and the window read the page the same way.
    expect(last.total).toBe(totalSeconds(scenes(document.body.innerHTML)));
    expect(last.total).toBe(15.5);
  });

  it("goes to a scene or to a time when asked, and stays held", async () => {
    await install();
    await say({ do: "scene", n: 2 });
    expect(active()).toEqual([false, false, true]);
    expect(heard[heard.length - 1]).toMatchObject({ t: 10.5, scene: 2, playing: false });
    await say({ do: "seek", t: 6 });
    expect(active()).toEqual([false, true, false]);
    expect(heard[heard.length - 1]).toMatchObject({ t: 6, scene: 1 });
    // Out of range is held to the ends, never an error.
    await say({ do: "seek", t: 400 });
    expect(heard[heard.length - 1]).toMatchObject({ t: 15.5, scene: 2 });
    await say({ do: "scene", n: -7 });
    expect(heard[heard.length - 1]).toMatchObject({ t: 0, scene: 0 });
    await say({ do: "seek", t: "not a time" });
    expect(heard[heard.length - 1]).toMatchObject({ t: 0, scene: 0 });
  });

  it("plays and pauses on the window's word, and a message that is not its own changes nothing", async () => {
    await install();
    await say({ do: "play" });
    expect(heard[heard.length - 1].playing).toBe(true);
    await say({ do: "pause" });
    expect(heard[heard.length - 1].playing).toBe(false);
    const before = heard.length;
    window.postMessage({ hark: "slide", n: 2 }, "*");
    window.postMessage("play", "*");
    await settle();
    expect(heard.length).toBe(before);
    expect(active()).toEqual([true, false, false]);
  });
});
