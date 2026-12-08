import { describe, expect, it } from "vitest";
import { applyTextEdit, canvasDocument, canvasSize, deckDocument, editableDocument, fitZoom, guardedDocument, hasOwnScript, slideCount } from "./artifactView";

const plainDeck = `<!doctype html><html><head><meta name="hark-kind" content="slides"><style>section{min-height:100vh}</style></head>
<body><section><h1>One</h1></section><section><h2>Two</h2></section><section><h2>Three</h2></section></body></html>`;
const ownPager = `<html><head><style>.slide{opacity:0}.slide.active{opacity:1}</style></head><body>
<section class="slide active">1</section><section class="slide">2</section><script>let i=0;</script></body></html>`;

describe("a deck is sections; Hark turns the pages", () => {
  it("counts the slides, by class or by top-level section", () => {
    expect(slideCount(plainDeck)).toBe(3);
    expect(slideCount(ownPager)).toBe(2);
    expect(slideCount("<html><body><h1>no slides</h1></body></html>")).toBe(0);
  });
  it("runs Hark's runtime in every deck and never the page's own script", () => {
    expect(hasOwnScript(plainDeck)).toBe(false);
    expect(hasOwnScript(ownPager)).toBe(true);
    const doc = deckDocument(plainDeck);
    expect(doc).toContain("hark-deck");
    expect(doc).toContain("postMessage");
    expect(doc.indexOf("hark-deck")).toBeLessThan(doc.indexOf("</body>"));
    const own = deckDocument(ownPager);
    expect(own).toContain("hark-deck");
    expect(own).not.toContain("let i=0");
    expect(own).toContain('<section class="slide">2</section>');
  });
});

describe("a design is a canvas: its size, and the zoom that fits", () => {
  it("reads the canvas size from the page, with a default", () => {
    expect(canvasSize('<meta name="hark-canvas" content="1440x2400">')).toEqual({ w: 1440, h: 2400 });
    expect(canvasSize("<meta name='hark-canvas' content='800 x 600'>")).toEqual({ w: 800, h: 600 });
    expect(canvasSize("<html></html>")).toEqual({ w: 1440, h: 900 });
    expect(canvasSize('<meta name="hark-canvas" content="banana">')).toEqual({ w: 1440, h: 900 });
  });
  it("fits the whole canvas in the room, never above 1:1", () => {
    expect(fitZoom(720, 450, 1440, 900)).toBe(0.5);
    expect(fitZoom(2000, 2000, 1440, 900)).toBe(1);
    expect(fitZoom(0, 0, 1440, 900)).toBeGreaterThan(0);
  });
});

describe("a page's text edited in place (fase 14.2)", () => {
  const page = `<html><body><section><h1>One</h1><p>Hello</p></section><section><h1>Two</h1><p>Hello</p></section></body></html>`;
  it("carries Hark's edit runtime into every frame, decks included", () => {
    const doc = editableDocument("<html><body><h1>x</h1></body></html>");
    expect(doc).toContain("hark-edit");
    expect(doc).toContain("contentEditable");
    expect(doc).toContain("removeAttribute('contenteditable')");
    expect(doc).toContain("hark: 'quote'");
    expect(doc).toContain("hark: 'probe'");
    expect(doc).not.toContain("contentEditable = 'false'");
    expect(doc.indexOf("hark-edit")).toBeLessThan(doc.indexOf("</body>"));
    expect(editableDocument("<h1>no body</h1>")).toContain("hark-edit");
    expect(deckDocument(page)).toContain("hark-edit");
  });
  it("replaces the one place the old text sits, and refuses an ambiguous or absent one", () => {
    expect(applyTextEdit(page, [{ before: "One", after: "Um" }])).toBe(page.replace("One", "Um"));
    expect(applyTextEdit(page, [{ before: "Hello", after: "Oi" }])).toBeNull();
    expect(applyTextEdit(page, [{ before: "Nope", after: "x" }])).toBeNull();
    expect(applyTextEdit(page, [{ before: "", after: "x" }])).toBeNull();
    expect(applyTextEdit(page, [{ before: "One", after: "One" }])).toBeNull();
  });
  it("tries the whole element first: a title repeated in <title> is still placed by its tag", () => {
    const deck = `<html><head><title>Billing v2</title></head><body><h1>Billing v2</h1><p>Billing v2 ships.</p></body></html>`;
    const out = applyTextEdit(deck, [
      { before: "<h1>Billing v2</h1>", after: "<h1>Billing v2 beta</h1>" },
      { before: "Billing v2", after: "Billing v2 beta" },
    ]);
    expect(out).toBe(deck.replace("<h1>Billing v2</h1>", "<h1>Billing v2 beta</h1>"));
    // The element serialised differently from the file (quotes): the inner text is the fallback.
    const quoted = `<html><body><h2 class='x'>Only here</h2></body></html>`;
    expect(applyTextEdit(quoted, [{ before: '<h2 class="x">Only here</h2>', after: '<h2 class="x">Here</h2>' }, { before: "Only here", after: "Here" }])).toBe(quoted.replace("Only here", "Here"));
  });
});

describe("canvasDocument", () => {
  // Over a frame the wheel never reaches the window: a design's frame
  // hands it up, so the canvas can be walked with the pointer on the page.
  it("is the editable page that also hands its wheel to the canvas", () => {
    const doc = canvasDocument("<html><body><h1>x</h1></body></html>");
    expect(doc).toContain("hark-edit");
    expect(doc).toContain("hark: 'wheel'");
    expect(doc.indexOf("hark-wheel")).toBeLessThan(doc.indexOf("</body>"));
  });

  it("a document that scrolls keeps its own wheel", () => {
    expect(editableDocument("<html><body><p>x</p></body></html>")).not.toContain("hark: 'wheel'");
    expect(deckDocument("<html><body><section>a</section></body></html>")).not.toContain("hark: 'wheel'");
  });
});

describe("guardedDocument", () => {
  const page = `<!doctype html><html><head><title>t</title><script>window.evil = 1</script></head><body onload="evil()"><button onclick="evil()">Pagar</button><script src="https://example.test/x.js"></script></body></html>`;
  const RUN = `<script data-hark-x>ok()</script>`;

  it("lets only Hark's script run: the page's are gone and its handlers are refused", () => {
    const doc = guardedDocument(page, RUN, "n0nce");
    expect(doc).toContain(`<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-n0nce'; object-src 'none'">`);
    expect(doc).not.toContain("window.evil = 1");
    expect(doc).not.toContain("example.test/x.js");
    expect(doc).toContain(`<script nonce="n0nce" data-hark-x>ok()</script>`);
    // One script tag in the whole document, and it is Hark's.
    expect(doc.match(/<script/g)).toHaveLength(1);
  });

  it("puts the rule before anything the page says, without unseating the doctype", () => {
    const doc = guardedDocument(page, RUN, "n");
    expect(doc.startsWith("<!doctype html><html><head><meta http-equiv")).toBe(true);
    expect(guardedDocument("<h1>x</h1>", RUN, "n").startsWith("<meta http-equiv")).toBe(true);
    expect(guardedDocument("<!DOCTYPE html>\n<h1>x</h1>", RUN, "n").startsWith("<!DOCTYPE html><meta http-equiv")).toBe(true);
    expect(guardedDocument(`<html lang="pt"><body>x</body></html>`, RUN, "n").startsWith(`<html lang="pt"><meta http-equiv`)).toBe(true);
  });

  it("a script the page leaves open swallows Hark's too: nothing runs", () => {
    const doc = guardedDocument(`<body><script>var open = 1;`, RUN, "n");
    // Hark's script sits inside the page's open one, which has no nonce.
    expect(doc.indexOf("<script>var open")).toBeLessThan(doc.indexOf(`<script nonce="n"`));
    expect(doc).toContain("script-src 'nonce-n'");
  });

  it("a nonce that could break out of the rule is refused", () => {
    expect(() => guardedDocument(page, RUN, `x'; script-src *`)).toThrow();
  });
});

describe("the piece runtime", () => {
  it("rides with every frame Hark's editor does", () => {
    for (const doc of [editableDocument("<body><p>x</p></body>"), canvasDocument("<body><p>x</p></body>"), deckDocument("<body><section>x</section></body>")]) {
      expect(doc).toContain("data-hark-pick");
    }
  });
});
