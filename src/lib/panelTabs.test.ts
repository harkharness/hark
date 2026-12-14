import { describe, expect, it } from "vitest";
import {
  EMPTY,
  MAX_PAGES,
  activate,
  closeTab,
  fromOldRail,
  fromStored,
  landed,
  makingTab,
  moveTab,
  openTab,
  pageTab,
  retarget,
  shellTab,
  togglePanel,
  toStored,
  FILES,
  BROWSER,
  BOARD,
  below,
  joinAll,
  joinTab,
  lowerTabs,
  setRatio,
  splitTab,
  toggleSplit,
  upperTabs,
  type Panel,
} from "./panelTabs";

const ids = (p: Panel) => p.tabs.map((t) => t.id);
const adr = pageTab("webhook-api", "adr-004");
const deck = pageTab("webhook-api", "rollout");

describe("opening a tab", () => {
  it("shows the panel, adds the tab at the end and makes it the one on screen", () => {
    const p = openTab(openTab(EMPTY, FILES), adr);
    expect(ids(p)).toEqual(["files", "page:webhook-api/adr-004"]);
    expect(p.active).toBe("page:webhook-api/adr-004");
    expect(p.shown).toBe(true);
  });

  it("a thing already open is brought to the front, never opened twice", () => {
    const p = openTab(openTab(openTab(EMPTY, FILES), adr), FILES);
    expect(ids(p)).toEqual(["files", "page:webhook-api/adr-004"]);
    expect(p.active).toBe("files");
  });

  it("several pages stay open side by side: opening one no longer replaces another", () => {
    const p = openTab(openTab(EMPTY, adr), deck);
    expect(ids(p)).toEqual(["page:webhook-api/adr-004", "page:webhook-api/rollout"]);
  });

  it("each shell is a tab of its own", () => {
    const p = openTab(openTab(EMPTY, shellTab("sh-1")), shellTab("sh-2"));
    expect(ids(p)).toEqual(["terminal:sh-1", "terminal:sh-2"]);
    expect(p.active).toBe("terminal:sh-2");
  });

  it("opening into a hidden panel shows it", () => {
    const hidden = togglePanel(openTab(EMPTY, FILES));
    expect(hidden.shown).toBe(false);
    expect(openTab(hidden, adr).shown).toBe(true);
  });

  it("past the limit of pages, the one looked at longest ago gives its place", () => {
    let p = EMPTY;
    for (let i = 0; i < MAX_PAGES; i++) p = openTab(p, pageTab("s", `p${i}`));
    // p0 is looked at again: p1 is now the stalest.
    p = activate(p, "page:s/p0");
    p = openTab(p, pageTab("s", "new"));
    expect(p.tabs.filter((t) => t.kind === "page")).toHaveLength(MAX_PAGES);
    expect(ids(p)).not.toContain("page:s/p1");
    expect(ids(p)).toContain("page:s/p0");
    expect(p.active).toBe("page:s/new");
  });

  it("the limit is of pages only: files, shells and the browser are never closed for one", () => {
    let p = openTab(openTab(openTab(EMPTY, FILES), BROWSER), shellTab("sh-1"));
    for (let i = 0; i <= MAX_PAGES; i++) p = openTab(p, pageTab("s", `p${i}`));
    expect(ids(p)).toEqual(expect.arrayContaining(["files", "browser", "terminal:sh-1"]));
  });
});

describe("closing a tab", () => {
  const three = openTab(openTab(openTab(EMPTY, FILES), adr), BROWSER);

  it("closing the one on screen moves to its neighbour on the right", () => {
    const p = closeTab(activate(three, "page:webhook-api/adr-004"), "page:webhook-api/adr-004");
    expect(ids(p)).toEqual(["files", "browser"]);
    expect(p.active).toBe("browser");
  });

  it("closing the last of the strip moves to the one before", () => {
    const p = closeTab(three, "browser");
    expect(p.active).toBe("page:webhook-api/adr-004");
  });

  it("closing another tab leaves the one on screen alone", () => {
    const p = closeTab(three, "files");
    expect(p.active).toBe("browser");
  });

  it("closing the only tab leaves the panel open and empty: the launcher", () => {
    const p = closeTab(openTab(EMPTY, FILES), "files");
    expect(p.tabs).toEqual([]);
    expect(p.active).toBeNull();
    expect(p.shown).toBe(true);
  });

  it("closing a tab that is not there changes nothing", () => {
    expect(closeTab(three, "nope")).toBe(three);
  });
});

describe("the panel as a whole", () => {
  it("is hidden and shown without losing its tabs", () => {
    const open = openTab(openTab(EMPTY, FILES), adr);
    const back = togglePanel(togglePanel(open));
    expect(back).toEqual(open);
  });

  it("an empty panel can be shown: that is the launcher", () => {
    expect(togglePanel(EMPTY)).toEqual({ ...EMPTY, shown: true });
  });

  it("activating a tab that is not there changes nothing", () => {
    const open = openTab(EMPTY, FILES);
    expect(activate(open, "browser")).toBe(open);
  });

  it("a tab is dragged to another place in the strip and stays the one on screen", () => {
    const p = moveTab(openTab(openTab(openTab(EMPTY, FILES), adr), BROWSER), "browser", 0);
    expect(ids(p)).toEqual(["browser", "files", "page:webhook-api/adr-004"]);
    expect(p.active).toBe("browser");
  });
});

describe("a page tab follows a link inside its page", () => {
  it("the tab becomes the page it went to, in the same place", () => {
    const p = retarget(openTab(openTab(EMPTY, adr), FILES), "page:webhook-api/adr-004", pageTab("webhook-api", "adr-005"));
    expect(ids(p)).toEqual(["page:webhook-api/adr-005", "files"]);
  });

  it("going to a page already open in another tab goes to that tab instead of making two", () => {
    const p = retarget(openTab(openTab(EMPTY, adr), deck), "page:webhook-api/rollout", adr);
    expect(ids(p)).toEqual(["page:webhook-api/adr-004"]);
    expect(p.active).toBe("page:webhook-api/adr-004");
  });
});

describe("what a chat remembers of its panel", () => {
  const live = openTab(openTab(openTab(openTab(EMPTY, FILES), shellTab("sh-1")), adr), BOARD);

  it("keeps the tabs, the one on screen and whether the panel was shown", () => {
    const back = fromStored(JSON.parse(JSON.stringify(toStored(activate(live, "files")))));
    expect(ids(back)).toEqual(["files", "page:webhook-api/adr-004", "board"]);
    expect(back.active).toBe("files");
    expect(back.shown).toBe(true);
  });

  it("never keeps a shell: a terminal is a process, not a view to reopen blind", () => {
    expect(JSON.stringify(toStored(live))).not.toContain("sh-1");
  });

  it("when the tab on screen was a shell, coming back lands on another tab", () => {
    const back = fromStored(toStored(activate(live, "terminal:sh-1")));
    expect(back.active).not.toBeNull();
    expect(ids(back)).toContain(back.active);
  });

  it("anything that is not a panel reads as an empty one", () => {
    for (const junk of [null, 7, "x", [], { tabs: "no" }, { tabs: [{ kind: "virus" }] }]) {
      expect(fromStored(junk).tabs).toEqual([]);
    }
  });

  it("a stored page with a path that climbs is dropped", () => {
    const back = fromStored({ tabs: [{ kind: "page", space: "../x", page: "a" }, { kind: "files" }], active: "files", shown: true });
    expect(ids(back)).toEqual(["files"]);
  });
});

describe("a chat that had the stacked panels of before", () => {
  it("gets a tab for each, and its page as a page tab", () => {
    const p = fromOldRail(["arquivos", "pagina", "browser"], { space: "webhook-api", id: "adr-004" });
    expect(ids(p)).toEqual(["files", "page:webhook-api/adr-004", "browser"]);
    expect(p.shown).toBe(true);
    expect(p.active).toBe("files");
  });

  it("a page panel with no page remembered, and panels that no longer exist, are left out", () => {
    expect(ids(fromOldRail(["pagina", "sessao", "terminal", "board"], undefined))).toEqual(["board"]);
  });

  it("nothing open before is a hidden, empty panel", () => {
    expect(fromOldRail([], undefined)).toEqual(EMPTY);
  });
});

describe("a page being made (a recipe was called)", () => {
  const making = makingTab("design", "design", "tela de cobrança");
  const page = pageTab("webhook-api", "tela-de-cobranca");

  it("opens as a tab at once, before any page exists", () => {
    const p = openTab(openTab(EMPTY, FILES), making);
    expect(ids(p)).toEqual(["files", "making"]);
    expect(p.active).toBe("making");
    expect(p.shown).toBe(true);
  });

  it("a second recipe takes the same tab: one page is made at a time", () => {
    const p = openTab(openTab(EMPTY, making), makingTab("slides", "slides", "rollout"));
    expect(ids(p)).toEqual(["making"]);
    expect(p.tabs[0]).toMatchObject({ command: "slides", request: "rollout" });
  });

  it("becomes the page the chat wrote, in place and on screen", () => {
    const p = landed(openTab(openTab(openTab(EMPTY, FILES), making), BROWSER), page);
    expect(ids(p)).toEqual(["files", page.id, "browser"]);
    expect(p.active).toBe(page.id);
    expect(p.shown).toBe(true);
  });

  it("closes when the page it waited for was already open", () => {
    const p = landed(openTab(openTab(EMPTY, page), making), page);
    expect(ids(p)).toEqual([page.id]);
    expect(p.active).toBe(page.id);
  });

  it("is never remembered: there is nothing to reopen", () => {
    const stored = toStored(openTab(openTab(EMPTY, FILES), making));
    expect(stored.tabs).toEqual([{ kind: "files" }]);
    expect(stored.active).toBe("files");
    expect(ids(fromStored({ tabs: [{ kind: "making" }], active: "making", shown: true }))).toEqual([]);
  });
});

describe("a page the chat wrote with no recipe", () => {
  const page = pageTab("webhook-api", "adr-005");

  it("gets a tab without taking the screen from what is being used", () => {
    const shell = shellTab("s1");
    const p = landed(openTab(EMPTY, shell), page);
    expect(ids(p)).toEqual([shell.id, page.id]);
    expect(p.active).toBe(shell.id);
  });

  it("does not open a panel that was closed", () => {
    const p = landed({ ...openTab(EMPTY, FILES), shown: false }, page);
    expect(ids(p)).toEqual(["files", page.id]);
    expect(p.shown).toBe(false);
    expect(landed(EMPTY, page).shown).toBe(false);
  });

  it("comes to the front when a page was what was on screen, or nothing was", () => {
    const other = pageTab("webhook-api", "overview");
    expect(landed(openTab(EMPTY, other), page).active).toBe(page.id);
    expect(landed({ ...EMPTY, shown: true }, page).active).toBe(page.id);
  });

  it("changes nothing when its tab is already there", () => {
    const p = openTab(openTab(EMPTY, page), FILES);
    expect(landed(p, page)).toBe(p);
  });
});

describe("the panel split in two", () => {
  const shell = shellTab("s1");
  const three = openTab(openTab(openTab(EMPTY, FILES), adr), shell);
  const up = (p: Panel) => upperTabs(p).map((t) => t.id);
  const low = (p: Panel) => lowerTabs(p).map((t) => t.id);

  it("sends a tab to the lower half, and the upper one shows what was looked at before", () => {
    const p = splitTab(three, shell.id);
    expect(up(p)).toEqual(["files", adr.id]);
    expect(low(p)).toEqual([shell.id]);
    expect(p.split?.active).toBe(shell.id);
    expect(p.active).toBe(adr.id);
    expect(p.split?.ratio).toBe(0.5);
    expect(below(p, shell.id)).toBe(true);
    expect(below(p, adr.id)).toBe(false);
    // The strip keeps its order: a split moves no tab in it.
    expect(ids(p)).toEqual(ids(three));
  });

  it("does not split a panel with one tab, nor a tab that is not there", () => {
    const one = openTab(EMPTY, FILES);
    expect(splitTab(one, "files")).toBe(one);
    expect(splitTab(three, "page:nope/x")).toBe(three);
    // The last tab upstairs stays upstairs: a half is never left empty.
    const p = splitTab(splitTab(three, shell.id), adr.id);
    expect(splitTab(p, "files")).toBe(p);
  });

  it("each half has its own tab on screen", () => {
    let p = splitTab(splitTab(three, shell.id), adr.id);
    expect(low(p)).toEqual([adr.id, shell.id]);
    expect(p.split?.active).toBe(adr.id);
    p = activate(p, shell.id);
    expect(p.split?.active).toBe(shell.id);
    expect(p.active).toBe("files");
    p = joinTab(p, adr.id);
    p = activate(p, "files");
    expect(p.active).toBe("files");
    expect(p.split?.active).toBe(shell.id);
  });

  it("a tab opened again is shown in the half it lives in", () => {
    const p = openTab(splitTab(three, shell.id), shell);
    expect(p.split?.active).toBe(shell.id);
    expect(p.active).toBe(adr.id);
    // A new tab opens upstairs.
    const q = openTab(p, deck);
    expect(up(q)).toEqual(["files", adr.id, deck.id]);
    expect(q.active).toBe(deck.id);
    expect(low(q)).toEqual([shell.id]);
  });

  it("closing the last tab of a half joins the panel again", () => {
    const p = splitTab(three, shell.id);
    const noLower = closeTab(p, shell.id);
    expect(noLower.split ?? null).toBeNull();
    expect(noLower.active).toBe(adr.id);
    const noUpper = closeTab(closeTab(p, "files"), adr.id);
    expect(noUpper.split ?? null).toBeNull();
    expect(ids(noUpper)).toEqual([shell.id]);
    expect(noUpper.active).toBe(shell.id);
  });

  it("a tab closed hands its half to a neighbour of the same half", () => {
    const four = openTab(three, deck);
    let p = splitTab(splitTab(four, shell.id), deck.id);
    // Lower: shell, deck (strip order). Closing deck, on screen there, leaves shell.
    p = closeTab(p, deck.id);
    expect(p.split?.active).toBe(shell.id);
    expect(p.active).toBe(adr.id);
    // Upper: files, adr. Closing adr, on screen, leaves files, not the shell beside it in the strip.
    p = closeTab(p, adr.id);
    expect(p.active).toBe("files");
    expect(low(p)).toEqual([shell.id]);
  });

  it("joins one tab, or all of them", () => {
    const p = splitTab(splitTab(three, shell.id), adr.id);
    const one = joinTab(p, adr.id);
    expect(low(one)).toEqual([shell.id]);
    expect(one.active).toBe(adr.id);
    expect(joinTab(one, shell.id).split ?? null).toBeNull();
    expect(joinTab(one, "files")).toBe(one);
    const all = joinAll(p);
    expect(all.split ?? null).toBeNull();
    expect(all.active).toBe("files");
    expect(ids(all)).toEqual(ids(three));
  });

  it("the strip's button splits with the tab on screen below, and joins when split", () => {
    const p = toggleSplit(three);
    expect(low(p)).toEqual([shell.id]);
    expect(toggleSplit(p).split ?? null).toBeNull();
    const one = openTab(EMPTY, FILES);
    expect(toggleSplit(one)).toBe(one);
  });

  it("a page that follows a link, or lands where it was awaited, stays in its half", () => {
    const p = retarget(splitTab(three, adr.id), adr.id, deck);
    expect(low(p)).toEqual([deck.id]);
    expect(p.split?.active).toBe(deck.id);
    const making = makingTab("design", "design", "a tela de cobrança");
    const waiting = splitTab(openTab(three, making), "making");
    const done = landed(waiting, deck);
    expect(low(done)).toEqual([deck.id]);
    expect(done.split?.active).toBe(deck.id);
    expect(done.active).toBe(shell.id);
  });

  it("a page that gives way at the limit leaves no half pointing at it", () => {
    let p = openTab(EMPTY, FILES);
    const first = pageTab("webhook-api", "p0");
    p = splitTab(openTab(p, first), first.id);
    for (let i = 1; i <= MAX_PAGES; i++) p = openTab(p, pageTab("webhook-api", `p${i}`));
    expect(ids(p)).not.toContain(first.id);
    expect(p.split ?? null).toBeNull();
  });

  it("the divider moves between a fifth and four fifths", () => {
    const p = splitTab(three, shell.id);
    expect(setRatio(p, 0.62).split?.ratio).toBe(0.62);
    expect(setRatio(p, 0.01).split?.ratio).toBe(0.2);
    expect(setRatio(p, 3).split?.ratio).toBe(0.8);
    expect(setRatio(p, Number.NaN)).toBe(p);
    expect(setRatio(three, 0.3)).toBe(three);
  });

  it("is remembered with the tabs, and a panel saved before the split reads as one", () => {
    const p = setRatio(splitTab(openTab(openTab(openTab(EMPTY, FILES), adr), BROWSER), "browser"), 0.4);
    const back = fromStored(JSON.parse(JSON.stringify(toStored(p))));
    expect(low(back)).toEqual(["browser"]);
    expect(back.split?.active).toBe("browser");
    expect(back.split?.ratio).toBe(0.4);
    expect(back.active).toBe(adr.id);
    const old = fromStored({ tabs: [{ kind: "files" }, { kind: "browser" }], active: "browser", shown: true });
    expect(old.split ?? null).toBeNull();
    expect(old.active).toBe("browser");
  });

  it("a shell is not remembered, so a half that only had shells is not either", () => {
    const stored = toStored(splitTab(three, shell.id));
    expect("split" in stored).toBe(false);
    expect(stored.active).toBe(adr.id);
    // The other way round: only the shell stayed upstairs.
    const p = splitTab(splitTab(three, "files"), adr.id);
    const other = toStored(p);
    expect("split" in other).toBe(false);
    expect(other.tabs).toEqual([{ kind: "files" }, { kind: "page", space: "webhook-api", page: "adr-004" }]);
  });

  it("a split read from the disk is repaired or dropped", () => {
    const tabs = [{ kind: "files" }, { kind: "browser" }, { kind: "board" }];
    const odd = fromStored({ tabs, active: "browser", shown: true, split: { tabs: ["browser", "browser", "page:x/y", 7], active: "nope", ratio: "wide" } });
    expect(low(odd)).toEqual(["browser"]);
    expect(odd.split?.active).toBe("browser");
    expect(odd.split?.ratio).toBe(0.5);
    expect(odd.active).toBe("files");
    expect(fromStored({ tabs, active: "files", shown: true, split: { tabs: ["files", "browser", "board"], active: "files", ratio: 0.5 } }).split ?? null).toBeNull();
    expect(fromStored({ tabs, active: "files", shown: true, split: "yes" }).split ?? null).toBeNull();
    expect(fromStored({ tabs, active: "files", shown: true, split: { tabs: [], active: "", ratio: 9 } }).split ?? null).toBeNull();
  });

  it("dragging a tab in the strip keeps it in its half", () => {
    const p = moveTab(splitTab(three, shell.id), shell.id, 0);
    expect(ids(p)).toEqual([shell.id, "files", adr.id]);
    expect(low(p)).toEqual([shell.id]);
  });
});
