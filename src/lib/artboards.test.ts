import { describe, expect, it } from "vitest";
import { artboardDocument, artboards, layoutArtboards, todoParts, withTodoStyle } from "./artboards";

const design = `<!doctype html><html><head><meta name="hark-kind" content="design"><meta name="hark-canvas" content="1280x800"><style>.c{color:red}</style></head>
<body>
<section data-artboard="Resumo"><h1>Resumo</h1></section>
<section class="dark" data-artboard="Lista de faturas" data-size="390x844"><ul><li>a</li></ul></section>
<section data-artboard='Estado vazio'><p>nada</p></section>
</body></html>`;

describe("artboards", () => {
  it("is the marked sections of a design, by name, in the order written", () => {
    expect(artboards(design).map((a) => a.name)).toEqual(["Resumo", "Lista de faturas", "Estado vazio"]);
  });

  it("each takes the size it says, or the design's own canvas", () => {
    const [a, b] = artboards(design);
    expect([a.w, a.h]).toEqual([1280, 800]);
    expect([b.w, b.h]).toEqual([390, 844]);
  });

  it("a design with no marked section is one sheet, as before", () => {
    expect(artboards("<html><body><h1>Tela</h1></body></html>")).toEqual([]);
  });

  it("an artboard with no name is numbered", () => {
    const list = artboards(`<body><div data-artboard>a</div><div data-artboard="">b</div></body>`);
    expect(list.map((a) => a.name)).toEqual(["1", "2"]);
  });

  it("the words data-artboard in a text or a comment are not an artboard", () => {
    expect(artboards(`<body><p>use data-artboard nas seções</p><!-- <section data-artboard="x"> --></body>`)).toEqual([]);
  });

  it("a size that is not a size falls back to the canvas", () => {
    const [a] = artboards(`<body><section data-artboard="A" data-size="grande">a</section></body>`);
    expect([a.w, a.h]).toEqual([1440, 900]);
  });

  it("an artboard still to do says so", () => {
    const list = artboards(`<body><section data-artboard="A">a</section><section data-artboard="B" data-todo>por fazer</section></body>`);
    expect(list.map((a) => a.todo)).toEqual([false, true]);
  });
});

describe("todoParts", () => {
  it("counts the parts a page still marks as to do", () => {
    expect(todoParts(`<body><section data-todo>x</section><div class="a" data-todo="Tabela">y</div><p>feito</p></body>`)).toBe(2);
  });

  it("the words in a text or a comment are not a part", () => {
    expect(todoParts(`<body><p>marque com data-todo</p><!-- <section data-todo> --></body>`)).toBe(0);
  });

  it("another attribute that ends the same way is not the mark", () => {
    expect(todoParts(`<body><section data-my-data-todo>x</section><section data-todoist="1">y</section></body>`)).toBe(0);
  });
});

describe("withTodoStyle", () => {
  it("draws the parts to do as to do, in a page that has one", () => {
    const out = withTodoStyle(`<html><head><title>t</title></head><body><section data-todo>x</section></body></html>`);
    expect(out).toContain("data-hark-todo");
    expect(out.indexOf("data-hark-todo")).toBeLessThan(out.indexOf("</head>"));
    expect(out).toContain("<section data-todo>x</section>");
  });

  it("leaves a finished page exactly as written", () => {
    const done = `<html><head></head><body><section>x</section></body></html>`;
    expect(withTodoStyle(done)).toBe(done);
  });
});

describe("artboardDocument", () => {
  it("is the same page with only that artboard showing", () => {
    const doc = artboardDocument(design, 1);
    // The one on screen is marked; the style hides every other.
    expect(doc).toMatch(/<section class="dark" data-hark-on data-artboard="Lista de faturas"/);
    expect((doc.match(/data-hark-on/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(doc).toContain("[data-artboard]:not([data-hark-on])");
  });

  it("keeps the page's own style and content, so the artboard looks as written", () => {
    const doc = artboardDocument(design, 0);
    expect(doc).toContain(".c{color:red}");
    expect(doc).toContain("<h1>Resumo</h1>");
  });

  it("marks one artboard only", () => {
    const doc = artboardDocument(design, 2);
    expect((doc.match(/<section[^>]* data-hark-on/g) ?? []).length).toBe(1);
    expect(doc).toMatch(/<section data-hark-on data-artboard='Estado vazio'/);
  });

  it("an index the design does not have gives the page as it is", () => {
    expect(artboardDocument(design, 9)).toBe(design);
    expect(artboardDocument("<body>x</body>", 0)).toBe("<body>x</body>");
  });

  it("a page with no head still gets the rule that hides the others", () => {
    const doc = artboardDocument(`<section data-artboard="A">a</section><section data-artboard="B">b</section>`, 0);
    expect(doc).toContain("[data-artboard]:not([data-hark-on])");
    expect(doc).toContain(`<section data-hark-on data-artboard="A">`);
  });
});

describe("layoutArtboards", () => {
  const three = [
    { name: "a", w: 1000, h: 600 },
    { name: "b", w: 400, h: 800 },
    { name: "c", w: 1000, h: 600 },
  ];

  it("puts them side by side with a gap, none over another", () => {
    const { boxes } = layoutArtboards(three, { gap: 100, perRow: 3 });
    expect(boxes.map((b) => b.x)).toEqual([0, 1100, 1600]);
    expect(boxes.every((b) => b.y === 0)).toBe(true);
  });

  it("starts a new row under the tallest of the row above", () => {
    const { boxes } = layoutArtboards(three, { gap: 100, perRow: 2 });
    expect(boxes[2]).toMatchObject({ x: 0, y: 900 });
  });

  it("says how big the whole board is", () => {
    const { w, h } = layoutArtboards(three, { gap: 100, perRow: 2 });
    expect(w).toBe(1500);
    expect(h).toBe(1500);
  });

  it("chooses a number per row by itself: a near square of many, one row of few", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: String(i), w: 100, h: 100 }));
    const rows = new Set(layoutArtboards(many).boxes.map((b) => b.y));
    expect(rows.size).toBe(3);
    expect(new Set(layoutArtboards(three).boxes.map((b) => b.y)).size).toBe(1);
  });

  it("no artboards is an empty board", () => {
    expect(layoutArtboards([])).toEqual({ boxes: [], w: 0, h: 0 });
  });
});
