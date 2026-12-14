/**
 * The side panel of a chat: one strip of tabs for everything that opens
 * beside the conversation (pages, shells, the files, the browser, the
 * board), as in the Claude Code app.
 *
 * It replaces the rail of stacked panels. Stacked, each panel had a frame
 * of its own and they shared the window's height: a page beside a
 * terminal was half a window tall, and a second page replaced the first.
 * In tabs, whatever is on screen has the whole height, and several pages
 * stay open. What was lost is seeing two things at once, and that is the
 * split: the panel in two halves, one above the other, each showing one
 * tab of the same strip (design/artefatos-de-perto, decision D1).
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
  /** The lower half, when the panel shows two tabs at once. */
  split?: Split | null;
};

/** The lower half of a split panel: the tabs that live there, the one on
 *  screen there, and how much of the height the upper half takes. */
export type Split = { tabs: string[]; active: string; ratio: number };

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
  if (p.tabs.some((t) => t.id === tab.id)) return show({ ...p, tabs: p.tabs.map((t) => (t.id === tab.id ? tab : t)), shown: true }, tab.id);
  let tabs = [...p.tabs, tab];
  let recent = seen(p.recent, tab.id);
  const pages = tabs.filter((t) => t.kind === "page");
  if (pages.length > MAX_PAGES) {
    // The page looked at longest ago: last in `recent`, or never looked at.
    const stale = [...pages].sort((a, b) => rank(recent, b.id) - rank(recent, a.id))[0];
    tabs = tabs.filter((t) => t.id !== stale.id);
    recent = recent.filter((r) => r !== stale.id);
  }
  // A new tab opens in the upper half; a page that gave way may have
  // been the lower one's.
  return settle({ tabs, active: tab.id, shown: true, recent, split: p.split });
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
  if (!p.tabs.some((t) => t.id === id)) return p;
  // The neighbour is one of the same half: the tab beside it in the
  // strip may be on screen in the other.
  const low = below(p, id);
  const half = (low ? lowerTabs(p) : upperTabs(p)).map((t) => t.id);
  const at = half.indexOf(id);
  const rest = half.filter((x) => x !== id);
  const heir = rest[at] ?? rest[at - 1] ?? null;
  const tabs = p.tabs.filter((t) => t.id !== id);
  const recent = p.recent.filter((r) => r !== id);
  if (low && p.split) {
    const split = { ...p.split, tabs: p.split.tabs.filter((x) => x !== id), active: p.split.active === id ? (heir ?? "") : p.split.active };
    return settle({ ...p, tabs, recent, split });
  }
  const next = settle({ ...p, tabs, recent, active: p.active === id ? heir : p.active });
  return { ...next, recent: next.active ? seen(next.recent, next.active) : next.recent };
}

/** Go to a tab, in the half it lives in. */
export function activate(p: Panel, id: string): Panel {
  if (!p.tabs.some((t) => t.id === id)) return p;
  return show(p, id);
}

/** The tab comes to the front of its own half. */
function show(p: Panel, id: string): Panel {
  const recent = seen(p.recent, id);
  if (p.split && below(p, id)) return { ...p, split: { ...p.split, active: id }, recent };
  return { ...p, active: id, recent };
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
  const swap = (x: string) => (x === id ? next.id : x);
  const split = p.split ? { ...p.split, tabs: p.split.tabs.map(swap), active: swap(p.split.active) } : p.split;
  return { ...p, tabs, active: p.active === id ? next.id : p.active, recent, split };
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

// ---------- the panel split in two ----------

/** How far the divider goes: neither half is ever a sliver. */
export const MIN_RATIO = 0.2;
export const MAX_RATIO = 0.8;
const EVEN = 0.5;

/** The tab lives in the lower half. */
export function below(p: Panel, id: string): boolean {
  return !!p.split && p.split.tabs.includes(id);
}
/** The tabs of each half, in the order of the strip. */
export function upperTabs(p: Panel): PanelTab[] {
  return p.split ? p.tabs.filter((t) => !p.split!.tabs.includes(t.id)) : p.tabs;
}
export function lowerTabs(p: Panel): PanelTab[] {
  return p.split ? p.tabs.filter((t) => p.split!.tabs.includes(t.id)) : [];
}

/** Of these ids, the one looked at last; the first when none was. */
function freshest(ids: string[], recent: string[]): string | null {
  return recent.find((r) => ids.includes(r)) ?? ids[0] ?? null;
}

/**
 * The panel put right after its tabs changed: the lower half holds only
 * tabs that exist, each half shows one of its own, and a half left with
 * nothing is no half: the panel is one again.
 */
function settle(p: Panel): Panel {
  if (!p.split) return p;
  const low = p.tabs.filter((t) => p.split!.tabs.includes(t.id)).map((t) => t.id);
  const up = p.tabs.filter((t) => !low.includes(t.id)).map((t) => t.id);
  if (low.length === 0) return { ...p, split: null, active: p.active && up.includes(p.active) ? p.active : freshest(up, p.recent) };
  if (up.length === 0) return { ...p, split: null, active: low.includes(p.split.active) ? p.split.active : freshest(low, p.recent) };
  return {
    ...p,
    active: p.active && up.includes(p.active) ? p.active : freshest(up, p.recent),
    split: { ...p.split, tabs: low, active: low.includes(p.split.active) ? p.split.active : (freshest(low, p.recent) as string) },
  };
}

/** Send a tab to the lower half, where it is the one on screen. The
 *  upper half goes back to what was looked at before. A panel with one
 *  tab upstairs is not split: there would be nothing to show there. */
export function splitTab(p: Panel, id: string): Panel {
  if (!p.tabs.some((t) => t.id === id) || below(p, id)) return p;
  const stay = upperTabs(p)
    .map((t) => t.id)
    .filter((x) => x !== id);
  if (stay.length === 0) return p;
  const split = { tabs: [...(p.split?.tabs ?? []), id], active: id, ratio: p.split?.ratio ?? EVEN };
  return settle({ ...p, split, active: p.active === id ? freshest(stay, p.recent) : p.active, recent: seen(p.recent, id) });
}

/** Bring a tab back to the upper half, on screen there. */
export function joinTab(p: Panel, id: string): Panel {
  if (!p.split || !below(p, id)) return p;
  const split = { ...p.split, tabs: p.split.tabs.filter((x) => x !== id) };
  return settle({ ...p, split, active: id, recent: seen(p.recent, id) });
}

/** One panel again; the upper half's tab stays on screen. */
export function joinAll(p: Panel): Panel {
  return p.split ? { ...p, split: null } : p;
}

/** The strip's one button: split with the tab on screen below, or join. */
export function toggleSplit(p: Panel): Panel {
  if (p.split) return joinAll(p);
  return p.active ? splitTab(p, p.active) : p;
}

/** The divider dragged: the share of the height the upper half takes. */
export function setRatio(p: Panel, ratio: number): Panel {
  if (!p.split || !Number.isFinite(ratio)) return p;
  return { ...p, split: { ...p.split, ratio: Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio)) } };
}

// ---------- what a chat remembers ----------

type Stored = { tabs: { kind: string; space?: string; page?: string }[]; active: string | null; shown: boolean; split?: Split };

/** A space or a page id as the store would accept it: one name, no climb. */
const plain = (s: unknown): s is string => typeof s === "string" && s !== "" && !s.startsWith(".") && !/[\\]/.test(s) && !s.split("/").some((seg) => seg === ".." || seg === "");

/** What is kept between runs: the tabs that are views. A shell is a
 *  process, and reopening one blind would run nothing the person asked. */
export function toStored(p: Panel): Stored {
  // Nor is a page still being made: there is nothing to reopen.
  const tabs = p.tabs.filter((t): t is Exclude<PanelTab, { kind: "terminal" | "making" }> => t.kind !== "terminal" && t.kind !== "making");
  const kept = tabs.map((t) => t.id);
  // A half that only had shells is gone with them: the panel comes back as one.
  const low = kept.filter((id) => below(p, id));
  const up = kept.filter((id) => !below(p, id));
  const split = p.split && low.length > 0 && up.length > 0 ? { tabs: low, active: low.includes(p.split.active) ? p.split.active : low[0], ratio: p.split.ratio } : null;
  const front = split ? up : kept;
  const active = p.active && front.includes(p.active) ? p.active : (front[0] ?? null);
  return {
    tabs: tabs.map((t) => (t.kind === "page" ? { kind: "page", space: t.space, page: t.page } : { kind: t.kind })),
    active,
    shown: p.shown,
    ...(split ? { split } : {}),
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
  const panel: Panel = { tabs, active, shown: r.shown !== false, recent: [active] };
  // A panel saved before the split has none, and reads as one.
  const s = (r as { split?: unknown }).split as Partial<Split> | null | undefined;
  if (!s || typeof s !== "object" || !Array.isArray(s.tabs)) return panel;
  const low = [...new Set(s.tabs.filter((id): id is string => typeof id === "string" && tabs.some((t) => t.id === id)))];
  const ratio = typeof s.ratio === "number" && Number.isFinite(s.ratio) ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, s.ratio)) : EVEN;
  const split = { tabs: low, active: typeof s.active === "string" ? s.active : "", ratio };
  const read = settle({ ...panel, active: low.includes(active) ? null : active, split });
  return { ...read, recent: [read.active, read.split?.active].filter((id): id is string => !!id) };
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
