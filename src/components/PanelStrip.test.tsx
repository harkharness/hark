// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import PanelStrip, { PanelLauncher, type LaunchItem, type StripTab } from "./PanelStrip";
import { t } from "../lib/i18n";

afterEach(cleanup);

const tabs: StripTab[] = [
  { id: "files", kind: "files", title: "Arquivos" },
  { id: "page:webhook-api/adr-004", kind: "page", title: "ADR 004" },
  { id: "terminal:sh-1", kind: "terminal", title: "Terminal 1" },
];
const items: LaunchItem[] = [
  { id: "terminal", label: "Terminal", shortcut: "⌘J" },
  { id: "files", label: "Arquivos", shortcut: "⇧⌘F", state: "aberto" },
  { id: "browser", label: "Navegador", shortcut: "⇧⌘B" },
];

function mount(over: Partial<React.ComponentProps<typeof PanelStrip>> = {}) {
  const on = { onActivate: vi.fn(), onClose: vi.fn(), onLaunch: vi.fn(), onHide: vi.fn(), onMove: vi.fn() };
  const view = render(<PanelStrip tabs={tabs} active="files" items={items} {...on} {...over} />);
  return { ...view, ...on };
}

describe("the strip of tabs of the side panel", () => {
  it("shows one tab per thing open, and says which is on screen", () => {
    const { getByRole, getAllByRole } = mount();
    expect(getAllByRole("tab").map((el) => el.textContent)).toEqual(["Arquivos", "ADR 004", "Terminal 1"]);
    expect(getByRole("tab", { name: "Arquivos" }).getAttribute("aria-selected")).toBe("true");
    expect(getByRole("tab", { name: "ADR 004" }).getAttribute("aria-selected")).toBe("false");
  });

  it("a click on a tab brings it to the screen", () => {
    const { getByRole, onActivate } = mount();
    fireEvent.click(getByRole("tab", { name: "ADR 004" }));
    expect(onActivate).toHaveBeenCalledWith("page:webhook-api/adr-004");
  });

  it("the x of a tab closes it without bringing it to the screen first", () => {
    const { getByTitle, onActivate, onClose } = mount();
    fireEvent.click(getByTitle(t("panel_tab_close", { name: "ADR 004" })));
    expect(onClose).toHaveBeenCalledWith("page:webhook-api/adr-004");
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("the middle button closes a tab, as in a browser", () => {
    const { getByRole, onClose } = mount();
    fireEvent(getByRole("tab", { name: "Terminal 1" }), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onClose).toHaveBeenCalledWith("terminal:sh-1");
  });

  it("the + lists what can be opened, each with its shortcut", () => {
    const { getByTitle, getByRole, queryByRole } = mount();
    expect(queryByRole("menu")).toBeNull();
    fireEvent.click(getByTitle(t("panel_new_tab")));
    const menu = getByRole("menu");
    expect(menu.textContent).toContain("Terminal");
    expect(menu.textContent).toContain("⌘J");
    expect(menu.textContent).toContain("Navegador");
  });

  it("an item already open says so in the menu", () => {
    const { getByTitle, getByRole } = mount();
    fireEvent.click(getByTitle(t("panel_new_tab")));
    expect(getByRole("menuitem", { name: /Arquivos/ }).textContent).toContain("aberto");
  });

  it("picking from the + asks for that thing and closes the menu", () => {
    const { getByTitle, getByRole, queryByRole, onLaunch } = mount();
    fireEvent.click(getByTitle(t("panel_new_tab")));
    fireEvent.click(getByRole("menuitem", { name: /Navegador/ }));
    expect(onLaunch).toHaveBeenCalledWith("browser");
    expect(queryByRole("menu")).toBeNull();
  });

  it("Escape closes the menu without opening anything", () => {
    const { getByTitle, queryByRole, onLaunch } = mount();
    fireEvent.click(getByTitle(t("panel_new_tab")));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    expect(onLaunch).not.toHaveBeenCalled();
  });

  it("one button hides the whole panel", () => {
    const { getByTitle, onHide } = mount();
    fireEvent.click(getByTitle(t("panel_hide")));
    expect(onHide).toHaveBeenCalled();
  });

  it("a tab dropped on another takes its place in the strip", () => {
    const { getByRole, onMove } = mount();
    const data = { setData: vi.fn(), getData: () => "terminal:sh-1", effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(getByRole("tab", { name: "Terminal 1" }), { dataTransfer: data });
    fireEvent.drop(getByRole("tab", { name: "Arquivos" }), { dataTransfer: data });
    expect(onMove).toHaveBeenCalledWith("terminal:sh-1", 0);
  });

  it("with no tab open the strip is still there: the + and the hide button", () => {
    const { getByTitle, queryAllByRole } = mount({ tabs: [], active: null });
    expect(queryAllByRole("tab")).toEqual([]);
    expect(getByTitle(t("panel_new_tab"))).toBeTruthy();
    expect(getByTitle(t("panel_hide"))).toBeTruthy();
  });

  it("a tab with unsaved work says so", () => {
    const { getByRole } = mount({ tabs: [{ ...tabs[0], dirty: true }, tabs[1]] });
    expect(getByRole("tab", { name: /Arquivos/ }).querySelector(".panel-tab-dirty")).toBeTruthy();
  });
});

describe("the strip of a panel split in two", () => {
  const shell = "terminal:sh-1";
  const split = { lower: [shell], lowerActive: shell };

  it("says which tab each half shows, and which tabs live below", () => {
    const { getByRole } = mount(split);
    expect(getByRole("tab", { name: "Arquivos" }).getAttribute("aria-selected")).toBe("true");
    expect(getByRole("tab", { name: "Terminal 1" }).getAttribute("aria-selected")).toBe("true");
    expect(getByRole("tab", { name: "ADR 004" }).getAttribute("aria-selected")).toBe("false");
    expect(getByRole("tab", { name: "Terminal 1" }).closest(".panel-tab")!.className).toContain("low");
    expect(getByRole("tab", { name: "Arquivos" }).closest(".panel-tab")!.className).not.toContain("low");
    expect(getByRole("tab", { name: "Terminal 1" }).getAttribute("title")).toBe(t("panel_tab_below", { name: "Terminal 1" }));
  });

  it("one button splits the panel, and joins it when it is split", () => {
    const onToggleSplit = vi.fn();
    const whole = mount({ onToggleSplit });
    const button = whole.getByTitle(t("panel_split"));
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(onToggleSplit).toHaveBeenCalledTimes(1);
    cleanup();
    const halves = mount({ onToggleSplit, ...split });
    expect(halves.getByTitle(t("panel_join")).getAttribute("aria-pressed")).toBe("true");
  });

  it("offers no split with one tab, where there would be nothing to show in a half", () => {
    const { queryByTitle } = mount({ onToggleSplit: vi.fn(), tabs: [tabs[0]] });
    expect(queryByTitle(t("panel_split"))).toBeNull();
  });

  it("a right click on a tab sends it below, or brings it back up", () => {
    const onSplit = vi.fn();
    const onJoin = vi.fn();
    const { getByRole, queryByRole } = mount({ onSplit, onJoin, ...split });
    fireEvent.contextMenu(getByRole("tab", { name: "ADR 004" }));
    expect(queryByRole("menuitem", { name: t("panel_tab_join") })).toBeNull();
    fireEvent.click(getByRole("menuitem", { name: t("panel_tab_split") }));
    expect(onSplit).toHaveBeenCalledWith("page:webhook-api/adr-004");
    expect(queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(getByRole("tab", { name: "Terminal 1" }));
    expect(queryByRole("menuitem", { name: t("panel_tab_split") })).toBeNull();
    fireEvent.click(getByRole("menuitem", { name: t("panel_tab_join") }));
    expect(onJoin).toHaveBeenCalledWith(shell);
  });

  it("the last tab of the upper half is not offered the way down", () => {
    const { getByRole, queryByRole } = mount({ onSplit: vi.fn(), onJoin: vi.fn(), lower: ["page:webhook-api/adr-004", shell], lowerActive: shell });
    fireEvent.contextMenu(getByRole("tab", { name: "Arquivos" }));
    expect(queryByRole("menuitem", { name: t("panel_tab_split") })).toBeNull();
    // The menu still closes the tab.
    expect(getByRole("menuitem", { name: t("panel_tab_close", { name: "Arquivos" }) })).toBeTruthy();
  });

  it("the tab's menu closes on Escape, and closes the tab when asked", () => {
    const { getByRole, queryByRole, onClose } = mount({ onSplit: vi.fn(), onJoin: vi.fn() });
    fireEvent.contextMenu(getByRole("tab", { name: "ADR 004" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(getByRole("tab", { name: "ADR 004" }));
    fireEvent.click(getByRole("menuitem", { name: t("panel_tab_close", { name: "ADR 004" }) }));
    expect(onClose).toHaveBeenCalledWith("page:webhook-api/adr-004");
  });
});

describe("the empty panel is a launcher", () => {
  it("lists what can be opened beside the chat, with shortcuts and what already runs", () => {
    const { getByRole } = render(<PanelLauncher items={items} onLaunch={vi.fn()} />);
    expect(getByRole("button", { name: /Terminal/ }).textContent).toContain("⌘J");
    expect(getByRole("button", { name: /Arquivos/ }).textContent).toContain("aberto");
  });

  it("a click opens that thing", () => {
    const onLaunch = vi.fn();
    const { getByRole } = render(<PanelLauncher items={items} onLaunch={onLaunch} />);
    fireEvent.click(getByRole("button", { name: /Navegador/ }));
    expect(onLaunch).toHaveBeenCalledWith("browser");
  });
});
