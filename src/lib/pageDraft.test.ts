import { describe, expect, it } from "vitest";
import { MAX_DRAFTS, calm, draftKind, draftOf, dropped, latest, settled, sizeOf, took, type Drafts, type PageDraft } from "./pageDraft";

const draft = (path: string, text = "…", done = false, space = "casa"): PageDraft => ({ space, path, text, done });

describe("which pages show while they are written", () => {
  it("a page of text or of html, by its file", () => {
    expect(draftKind("guia.md")).toBe("markdown");
    expect(draftKind("notas/GUIA.MD")).toBe("markdown");
    expect(draftKind("home.html")).toBe("html");
    expect(draftKind("home.htm")).toBe("html");
  });

  it("never a page that is data: half a sheet is not a sheet", () => {
    expect(draftKind("custos.sheet.json")).toBeNull();
    expect(draftKind("quadro.board.json")).toBeNull();
    expect(draftKind("painel.data.json")).toBeNull();
    expect(draftKind("notas.txt")).toBeNull();
    expect(draftKind("")).toBeNull();
  });
});

describe("the html so far, cut where it reads the same next time", () => {
  it("a tag still being written is left out", () => {
    expect(settled("<h1>Olá</h1><p cla")).toBe("<h1>Olá</h1>");
    expect(settled("<h1>Olá</h1></")).toBe("<h1>Olá</h1>");
    expect(settled('<a href="https://exemplo.test/pa')).toBe("");
    expect(settled("<p>um</p><!-- nota")).toBe("<p>um</p>");
  });

  it("an entity still being written is left out", () => {
    expect(settled("<p>pão &am")).toBe("<p>pão ");
    expect(settled("<p>pão &amp; vinho")).toBe("<p>pão &amp; vinho");
    expect(settled("<p>&#82")).toBe("<p>");
  });

  it("what is whole stays as it came", () => {
    expect(settled("<h1>Olá</h1><p>mundo</p>")).toBe("<h1>Olá</h1><p>mundo</p>");
    // A sign in prose is not a tag.
    expect(settled("<p>3 < 5 e 5 > 3, e depois 2 < 4")).toBe("<p>3 < 5 e 5 > 3, e depois 2 < 4");
    expect(settled("<p>a & b")).toBe("<p>a & b");
    expect(settled("")).toBe("");
  });
});

describe("the drafts one chat holds", () => {
  it("the same file is said again and again: one draft, the newest text", () => {
    let d: Drafts = {};
    d = took(d, draft("guia.md", "Ol"));
    d = took(d, draft("guia.md", "Olá, mundo"));
    expect(Object.keys(d)).toHaveLength(1);
    expect(draftOf(d, "casa", "guia.md")?.text).toBe("Olá, mundo");
  });

  it("a page is found by its space and its file, and by nothing looser", () => {
    const d = took({}, draft("guia.md"));
    expect(draftOf(d, "casa", "guia.md")).not.toBeNull();
    expect(draftOf(d, "outra", "guia.md")).toBeNull();
    expect(draftOf(d, "casa", "notas/guia.md")).toBeNull();
    expect(draftOf(d, "casa", "guia.html")).toBeNull();
    expect(draftOf(undefined, "casa", "guia.md")).toBeNull();
  });

  it("what cannot be shown half written is not kept", () => {
    const d = took({}, draft("custos.sheet.json", '{"tabs":['));
    expect(d).toEqual({});
  });

  it("the page that landed lets go of its own draft only", () => {
    let d = took(took({}, draft("um.md")), draft("dois.html"));
    d = dropped(d, "casa", "um.md");
    expect(draftOf(d, "casa", "um.md")).toBeNull();
    expect(draftOf(d, "casa", "dois.html")).not.toBeNull();
    // Nothing to drop is the same object: no render for it.
    expect(dropped(d, "casa", "nada.md")).toBe(d);
  });

  it("the tab that waits for a page shows the one written last", () => {
    let d = took({}, draft("um.md", "um"));
    d = took(d, draft("dois.html", "dois"));
    expect(latest(d)?.path).toBe("dois.html");
    // The first one said again is the one being written now.
    d = took(d, draft("um.md", "um e mais"));
    expect(latest(d)?.path).toBe("um.md");
    expect(latest({})).toBeNull();
    expect(latest(undefined)).toBeNull();
  });

  it("only so many are held: the oldest gives way", () => {
    let d: Drafts = {};
    for (let i = 0; i < MAX_DRAFTS + 2; i += 1) d = took(d, draft(`p${i}.md`));
    expect(Object.keys(d)).toHaveLength(MAX_DRAFTS);
    expect(draftOf(d, "casa", "p0.md")).toBeNull();
    expect(draftOf(d, "casa", `p${MAX_DRAFTS + 1}.md`)).not.toBeNull();
  });
});

describe("how much was written", () => {
  it("in whole kB, and never nothing", () => {
    expect(sizeOf("")).toBe(1);
    expect(sizeOf("x".repeat(600))).toBe(1);
    expect(sizeOf("x".repeat(3 * 1024 + 100))).toBe(3);
  });
});

describe("how often a page is drawn again", () => {
  it("a few times a second while it is small, less often as it grows", () => {
    expect(calm(2_000)).toBe(450);
    expect(calm(40_000)).toBeGreaterThan(calm(2_000));
    expect(calm(200_000)).toBeGreaterThan(calm(40_000));
    // Never slower than a reader would take for stuck.
    expect(calm(10_000_000)).toBeLessThanOrEqual(1500);
  });
});
