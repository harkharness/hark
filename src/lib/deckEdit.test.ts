// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { addSlide, deckSlides, duplicateSlide, moveSlide, removeSlide } from "./deckEdit";

const HEAD = `<!doctype html>
<html><head><title>Deck <section> in a title</title>
<style>section { padding: 40px } /* <section> */</style>
</head>
<body>
  <!-- <section>not a slide</section> -->
`;
const ONE = `<section class="slide cover" id="s1" data-note="a > b">
    <h1 id="t">One</h1>
    <label for="t">see</label> <a href="#t">up</a>
    <section class="inner"><p>nested</p></section>
  </section>`;
const TWO = `<section class="slide" title='x > "y"'>
    <h2>Two</h2>
  </section>`;
const THREE = `<section class="slide">
    <h2>Three</h2>
  </section>`;
const TAIL = `
  <script>var s = "<section>";</script>
</body></html>
`;
const GAP = "\n  ";
const deck = HEAD + ONE + GAP + TWO + GAP + THREE + TAIL;

/** How many slides the page has for the frame's own rule. */
function shown(html: string): number {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.querySelectorAll("section.slide, [data-slide]").length || doc.querySelectorAll("body > section").length || doc.querySelectorAll("body > * > section").length;
}
function ids(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll("[id]")].map((e) => e.id);
}

describe("the slides of a deck, found in its text", () => {
  it("are the marked sections, whole, and nothing that only looks like one", () => {
    const slides = deckSlides(deck)!;
    expect(slides.map((s) => deck.slice(s.start, s.end))).toEqual([ONE, TWO, THREE]);
  });

  it("are the outermost sections when none is marked", () => {
    const plain = `<body><main><section><h1>A</h1><section><p>inner</p></section></section><section><h2>B</h2></section></main></body>`;
    const slides = deckSlides(plain)!;
    expect(slides.map((s) => plain.slice(s.start, s.end))).toEqual(["<section><h1>A</h1><section><p>inner</p></section></section>", "<section><h2>B</h2></section>"]);
  });

  it("are not guessed: a section left open, or slides the frame counts another way, is no deck to edit", () => {
    expect(deckSlides(`<body><section class="slide"><h1>A</h1><section class="slide"><h2>B</h2></section></body>`)).toBeNull();
    expect(deckSlides(`<body><div data-slide><h1>A</h1></div><div data-slide><h2>B</h2></div><section>aside</section></body>`)).toBeNull();
    expect(deckSlides(`<body><p>no slides</p></body>`)).toBeNull();
    // A slide inside a slide cannot be moved apart from it.
    expect(deckSlides(`<body><section class="slide"><section class="slide">in</section></section></body>`)).toBeNull();
  });
});

describe("moving a slide", () => {
  it("changes the order and not one byte outside the slides", () => {
    expect(moveSlide(deck, 0, 2)).toEqual({ html: HEAD + TWO + GAP + THREE + GAP + ONE + TAIL, at: 2 });
    expect(moveSlide(deck, 2, 0)).toEqual({ html: HEAD + THREE + GAP + ONE + GAP + TWO + TAIL, at: 0 });
    expect(moveSlide(deck, 1, 2)).toEqual({ html: HEAD + ONE + GAP + THREE + GAP + TWO + TAIL, at: 2 });
  });

  it("is nothing when the slide would stay, or the place is not there", () => {
    expect(moveSlide(deck, 1, 1)).toBeNull();
    expect(moveSlide(deck, 0, 3)).toBeNull();
    expect(moveSlide(deck, -1, 0)).toBeNull();
    expect(moveSlide(deck, 0.5, 1)).toBeNull();
  });
});

describe("duplicating a slide", () => {
  it("puts the copy right after it, with ids of its own", () => {
    const out = duplicateSlide(deck, 0)!;
    expect(out.at).toBe(1);
    expect(shown(out.html)).toBe(4);
    const slides = deckSlides(out.html)!;
    expect(out.html.slice(slides[0].start, slides[0].end)).toBe(ONE);
    const copy = out.html.slice(slides[1].start, slides[1].end);
    expect(copy).toBe(ONE.replace('id="s1"', 'id="s1-2"').replace('id="t"', 'id="t-2"').replace('for="t"', 'for="t-2"').replace('href="#t"', 'href="#t-2"'));
    expect(out.html).toBe(HEAD + ONE + GAP + copy + GAP + TWO + GAP + THREE + TAIL);
    expect(new Set(ids(out.html)).size).toBe(ids(out.html).length);
  });

  it("picks an id nobody has when the copy is copied again", () => {
    const twice = duplicateSlide(duplicateSlide(deck, 0)!.html, 0)!;
    expect(ids(twice.html).sort()).toEqual(["s1", "s1-2", "s1-3", "t", "t-2", "t-3"]);
  });

  it("leaves behind what Hark only puts on a slide while it is shown", () => {
    const seen = `<body><section class="slide" data-hark-slide="" data-hark-active data-keep="1"><h1 data-hark-editing="">A</h1></section></body>`;
    const out = duplicateSlide(seen, 0)!;
    expect(out.html).toBe(`<body><section class="slide" data-hark-slide="" data-hark-active data-keep="1"><h1 data-hark-editing="">A</h1></section><section class="slide" data-keep="1"><h1>A</h1></section></body>`);
  });
});

describe("adding a slide", () => {
  it("puts a blank one after the slide, dressed like its neighbour, with a title to edit", () => {
    const out = addSlide(deck, 1, "Novo slide")!;
    expect(out.at).toBe(2);
    expect(out.html).toBe(HEAD + ONE + GAP + TWO + GAP + `<section class="slide">\n    <h2>Novo slide</h2>\n  </section>` + GAP + THREE + TAIL);
    expect(shown(out.html)).toBe(4);
  });

  it("after the last slide it is set apart the way the others are, and a lone slide keeps its line", () => {
    expect(addSlide(deck, 2, "Fim")!.html).toBe(HEAD + ONE + GAP + TWO + GAP + THREE + GAP + `<section class="slide">\n    <h2>Fim</h2>\n  </section>` + TAIL);
    const lone = `<body>\n  <section class=slide>\n    <h1>Only</h1>\n  </section>\n</body>`;
    expect(addSlide(lone, 0, "Next")!.html).toBe(`<body>\n  <section class=slide>\n    <h1>Only</h1>\n  </section>\n  <section class=slide>\n    <h2>Next</h2>\n  </section>\n</body>`);
    expect(addSlide(deck, 3, "x")).toBeNull();
  });

  it("carries the mark the deck counts its slides by, and none of the neighbour's own things", () => {
    const marked = `<body><section data-slide id="a" style="color:red" class='big slide'><h1>A</h1></section></body>`;
    expect(addSlide(marked, 0, "New")!.html).toBe(`<body><section data-slide id="a" style="color:red" class='big slide'><h1>A</h1></section><section data-slide class='big slide'><h2>New</h2></section></body>`);
    const plain = `<body><section><h1>A</h1></section><section><h1>B</h1></section></body>`;
    expect(addSlide(plain, 1, "a < b & c")).toEqual({ html: `<body><section><h1>A</h1></section><section><h1>B</h1></section><section><h2>a &lt; b &amp; c</h2></section></body>`, at: 2 });
  });
});

describe("removing a slide", () => {
  it("takes the slide and the blank that set it apart, and leaves the rest", () => {
    expect(removeSlide(deck, 1)).toEqual({ html: HEAD + ONE + GAP + THREE + TAIL, at: 1 });
    expect(removeSlide(deck, 0)).toEqual({ html: HEAD + TWO + GAP + THREE + TAIL, at: 0 });
    expect(removeSlide(deck, 2)).toEqual({ html: HEAD + ONE + GAP + TWO + TAIL, at: 1 });
    expect(removeSlide(deck, 3)).toBeNull();
  });

  it("never leaves a deck without slides", () => {
    const one = `<body><section class="slide"><h1>Only</h1></section></body>`;
    expect(removeSlide(one, 0)).toBeNull();
    expect(moveSlide(one, 0, 0)).toBeNull();
    expect(shown(duplicateSlide(one, 0)!.html)).toBe(2);
    expect(shown(addSlide(one, 0, "Next")!.html)).toBe(2);
  });
});
