/**
 * The side panel of a chat: one strip of tabs for everything that opens
 * beside the conversation (pages, shells, the files, the browser, the
 * board), as in the Claude Code app.
 *
 * It replaces the rail of stacked panels. Stacked, each panel had a frame
 * of its own and they shared the window's height: a page beside a
 * terminal was half a window tall, and a second page replaced the first.
 * In tabs, whatever is on screen has the whole height, and several pages
 * stay open. What is lost is seeing two things at once; that comes back
 * with a split, later (design/artefatos-de-perto, decision D1).
 *
 * Pure: the state of one chat's panel and what each gesture does to it.
 * Empty and shown, the panel is the launcher.
 */

export type PanelTab =
  | { id: string; kind: "page"; space: string; page: string }
  | { id: string; kind: "terminal"; shell: string }
  | { id: "files"; kind: "files" }
  | { id: "browser"; kind: "browser" }
  | { id: "board"; kind: "board" }
  /** A page a recipe was called for, before the agent wrote it: the tab
   *  is there from the command, and becomes the page (`landed`). */
  | { id: "making"; kind: "making"; command: string; pageKind: string; request: string };

export type Panel = {
  tabs: PanelTab[];
  /** The tab on screen; null when there is none (the launcher). */
  active: string | null;
  /** The panel itself, hidden or shown: hiding keeps the tabs. */
  shown: boolean;
  /** Tab ids, the one looked at last first: who gives way at the limit. */
  recent: string[];
};

/** How many pages one chat keeps open. Pages are the only tabs that pile
 *  up by themselves (a click on every output); the rest is opened one by
 *  one, by hand. */
export const MAX_PAGES = 8;

export const EMPTY: Panel = { tabs: [], active: null, shown: false, recent: [] };
export const FILES: PanelTab = { id: "files", kind: "files" };
export const BROWSER: PanelTab = { id: "browser", kind: "browser" };
export const BOARD: PanelTab = { id: "board", kind: "board" };
export const pageTab = (space: string, page: string): PanelTab => ({ id: `page:${space}/${page}`, kind: "page", space, page });
export const shellTab = (shell: string): PanelTab => ({ id: `terminal:${shell}`, kind: "terminal", shell });
export const makingTab = (command: string, pageKind: string, request: string): PanelTab => ({ id: "making", kind: "making", command, pageKind, request });

const seen = (recent: string[], id: string) => [id, ...recent.filter((r) => r !== id)];

/** Open a tab, or go to it when it is already there. */
export function openTab(p: Panel, tab: PanelTab): Panel {
  // The tab that is there takes what the new one says (a second recipe
  // called while the first is still being made).
  if (p.tabs.some((t) => t.id === tab.id)) return { ...p, tabs: p.tabs.map((t) => (t.id === tab.id ? tab : t)), active: tab.id, shown: true, recent: seen(p.recent, tab.id) };
  let tabs = [...p.tabs, tab];
  let recent = seen(p.recent, tab.id);
  const pages = tabs.filter((t) => t.kind === "page");
  if (pages.length > MAX_PAGES) {
    // The page looked at longest ago: last in `recent`, or never looked at.
    const stale = [...pages].sort((a, b) => rank(recent, b.id) - rank(recent, a.id))[0];
    tabs = tabs.filter((t) => t.id !== stale.id);
    recent = recent.filter((r) => r !== stale.id);
  }
  return { tabs, active: tab.id, shown: true, recent };
}

/** Where an id stands in `recent`; never seen is the stalest. */
function rank(recent: string[], id: string): number {
  const at = recent.indexOf(id);
  return at < 0 ? Number.MAX_SAFE_INTEGER : at;
}

/** Close a tab. The one on screen hands over to its right neighbour, or
 *  to the left one at the end of the strip. The last tab closed leaves
 *  the panel open and empty. */
export function closeTab(p: Panel, id: string): Panel {
  const at = p.tabs.findIndex((t) => t.id === id);
  if (at < 0) return p;
  const tabs = p.tabs.filter((t) => t.id !== id);
  const active = p.active === id ? (tabs[at] ?? tabs[at - 1])?.id ?? null : p.active;
  const recent = p.recent.filter((r) => r !== id);
  return { ...p, tabs, active, recent: active ? seen(recent, active) : recent };
}

export function activate(p: Panel, id: string): Panel {
  if (!p.tabs.some((t) => t.id === id)) return p;
  return { ...p, active: id, recent: seen(p.recent, id) };
}

export function togglePanel(p: Panel): Panel {
  return { ...p, shown: !p.shown };
}

/** Drag a tab to another place in the strip. */
export function moveTab(p: Panel, id: string, to: number): Panel {
  const from = p.tabs.findIndex((t) => t.id === id);
  if (from < 0) return p;
  const tabs = [...p.tabs];
  const [tab] = tabs.splice(from, 1);
  tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, tab);
  return { ...p, tabs };
}

/** A tab follows a link inside itself (a page names another page): the
 *  tab becomes the new thing, in place. When that thing already has a
 *  tab, this one closes and that one comes to the front. */
export function retarget(p: Panel, id: string, next: PanelTab): Panel {
  if (id === next.id) return p;
  if (p.tabs.some((t) => t.id === next.id)) return activate(closeTab(p, id), next.id);
  if (!p.tabs.some((t) => t.id === id)) return p;
  const tabs = p.tabs.map((t) => (t.id === id ? next : t));
  const recent = seen(p.recent.filter((r) => r !== id), next.id);
  return { ...p, tabs, active: p.active === id ? next.id : p.active, recent };
}

/**
 * The chat wrote a page. A page a recipe was waiting for takes the
 * waiting tab's place, on screen: that is what the person asked to see.
 * Any other page gets a tab without taking anything: it comes to the
 * front only when a page (or nothing) was on screen, and a closed panel
 * stays closed. An agent that writes five notes while one works in the
 * terminal must not be five interruptions.
 */
export function landed(p: Panel, page: PanelTab): Panel {
  if (p.tabs.some((t) => t.id === "making")) return { ...activate(retarget(p, "making", page), page.id), shown: true };
  if (p.tabs.some((t) => t.id === page.id)) return p;
  const onScreen = p.tabs.find((t) => t.id === p.active);
  const opened = openTab(p, page);
  if (!onScreen || onScreen.kind === "page") return { ...opened, shown: p.shown };
  // Behind what is in use, and the last to have been looked at.
  return { ...opened, active: p.active, shown: p.shown, recent: [...opened.recent.filter((r) => r !== page.id), page.id] };
}

// ---------- what a chat remembers ----------

type Stored = { tabs: { kind: string; space?: string; page?: string }[]; active: string | null; shown: boolean };

/** A space or a page id as the store would accept it: one name, no climb. */
const plain = (s: unknown): s is string => typeof s === "string" && s !== "" && !s.startsWith(".") && !/[\\]/.test(s) && !s.split("/").some((seg) => seg === ".." || seg === "");

/** What is kept between runs: the tabs that are views. A shell is a
 *  process, and reopening one blind would run nothing the person asked. */
export function toStored(p: Panel): Stored {
  // Nor is a page still being made: there is nothing to reopen.
  const tabs = p.tabs.filter((t): t is Exclude<PanelTab, { kind: "terminal" | "making" }> => t.kind !== "terminal" && t.kind !== "making");
  const active = tabs.some((t) => t.id === p.active) ? p.active : (tabs[0]?.id ?? null);
  return {
    tabs: tabs.map((t) => (t.kind === "page" ? { kind: "page", space: t.space, page: t.page } : { kind: t.kind })),
    active,
    shown: p.shown,
  };
}

/** A panel read back from the disk, which may hold anything. */
export function fromStored(raw: unknown): Panel {
  const r = raw as Partial<Stored> | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.tabs)) return EMPTY;
  const tabs: PanelTab[] = [];
  for (const t of r.tabs) {
    const tab =
      t?.kind === "page" && plain(t.space) && !t.space.includes("/") && plain(t.page)
        ? pageTab(t.space, t.page)
        : t?.kind === "files"
          ? FILES
          : t?.kind === "browser"
            ? BROWSER
            : t?.kind === "board"
              ? BOARD
              : null;
    if (tab && !tabs.some((x) => x.id === tab.id)) tabs.push(tab);
  }
  if (tabs.length === 0) return { ...EMPTY, shown: r.shown === true };
  const active = tabs.some((t) => t.id === r.active) ? (r.active as string) : tabs[0].id;
  return { tabs, active, shown: r.shown !== false, recent: [active] };
}

/** The stacked rail a chat had before the tabs, as tabs: its panels in
 *  the order they were, and the one page it showed. */
export function fromOldRail(rail: string[], page: { space: string; id: string } | undefined): Panel {
  let p = EMPTY;
  for (const item of rail) {
    const tab = item === "arquivos" ? FILES : item === "browser" ? BROWSER : item === "board" ? BOARD : item === "pagina" && page ? pageTab(page.space, page.id) : null;
    if (tab) p = openTab(p, tab);
  }
  return p.tabs.length ? activate(p, p.tabs[0].id) : EMPTY;
}
