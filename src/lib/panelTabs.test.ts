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
