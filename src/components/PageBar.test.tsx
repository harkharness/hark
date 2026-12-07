// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import PageBar, { Palette } from "./PageBar";
import { t } from "../lib/i18n";
import type { ArtifactNode } from "../types";

afterEach(cleanup);

const node: ArtifactNode = {
  id: "tela-de-cobranca",
  title: "Tela de cobrança",
  path: "tela-de-cobranca.html",
  kind: "design",
  parent: null,
  updated_at: new Date(Date.now() - 3600e3).toISOString(),
  origin: { task: "Billing endpoint v2", session_id: "s-1" },
  links: [],
};

function mount(over: Partial<React.ComponentProps<typeof PageBar>> = {}) {
  const on = { onSource: vi.fn(), onScripts: vi.fn(), onComments: vi.fn(), onTake: vi.fn(), onShare: vi.fn(), onLinks: vi.fn(), onOpenTask: vi.fn(), onReveal: vi.fn() };
  const view = render(
    <PageBar node={node} space="webhook-api" crumbs={["Decisões"]} abs="/Users/ana/.hark/artifacts/webhook-api/tela-de-cobranca.html" html source={false} scripts={false} commenting={false} openComments={2} {...on} {...over} />,
  );
  return { ...view, ...on };
}

describe("the one-line bar of a page", () => {
  it("is one row: the page's name, and its actions as icons", () => {
    const { container, getByText } = mount();
    expect(container.querySelectorAll(".art-bar")).toHaveLength(1);
    expect(getByText("Tela de cobrança")).toBeTruthy();
    // No labelled pills, no second line of metadata.
    expect(container.querySelector(".art-meta")).toBeNull();
    expect(container.querySelectorAll(".art-bar .pill-btn")).toHaveLength(0);
  });

  it("what the page is and where it came from is behind its name, not on the screen", () => {
    const { queryByText, getByTitle, getByRole } = mount();
    expect(queryByText("tela-de-cobranca.html")).toBeNull();
    fireEvent.click(getByTitle(t("bar_menu")));
    const menu = getByRole("menu");
    expect(menu.textContent).toContain("tela-de-cobranca.html");
    expect(menu.textContent).toContain("webhook-api");
    expect(menu.textContent).toContain("Decisões");
    expect(menu.textContent).toContain("Billing endpoint v2");
  });

  it("the chat it was born in opens from the menu", () => {
    const { getByTitle, getByRole, onOpenTask } = mount();
    fireEvent.click(getByTitle(t("bar_menu")));
    fireEvent.click(getByRole("menuitem", { name: new RegExp(t("bar_open_origin")) }));
    expect(onOpenTask).toHaveBeenCalledWith("Billing endpoint v2", "s-1");
  });

  it("a page nobody's chat wrote offers no chat to open", () => {
    const { getByTitle, queryByRole } = mount({ node: { ...node, origin: null } });
    fireEvent.click(getByTitle(t("bar_menu")));
    expect(queryByRole("menuitem", { name: new RegExp(t("bar_open_origin")) })).toBeNull();
  });

  it("the menu closes on Escape and on a choice", () => {
    const { getByTitle, queryByRole, getByRole } = mount();
    fireEvent.click(getByTitle(t("bar_menu")));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    fireEvent.click(getByTitle(t("bar_menu")));
    fireEvent.click(getByRole("menuitem", { name: new RegExp(t("bar_reveal")) }));
    expect(queryByRole("menu")).toBeNull();
  });

  it("comments say how many are open, and the button opens them", () => {
    const { getByTitle, onComments } = mount();
    const btn = getByTitle(t("cm_btn_hint"));
    expect(btn.textContent).toContain("2");
    fireEvent.click(btn);
    expect(onComments).toHaveBeenCalled();
  });

  it("source, take to a chat and share are one icon each", () => {
    const { getByTitle, onSource, onTake, onShare } = mount();
    fireEvent.click(getByTitle(t("art_source_hint")));
    fireEvent.click(getByTitle(t("art_take_to_hint")));
    fireEvent.click(getByTitle(t("share_title")));
    expect(onSource).toHaveBeenCalled();
    expect(onTake).toHaveBeenCalled();
    expect(onShare).toHaveBeenCalled();
  });

  it("scripts on is a state of its button, said as a warning, not a pill that stays", () => {
    const off = mount();
    expect(off.getByTitle(t("art_scripts_hint")).className).not.toContain("warn");
    cleanup();
    const on = mount({ scripts: true });
    expect(on.getByTitle(t("art_scripts_hint")).className).toContain("warn");
    fireEvent.click(on.getByTitle(t("art_scripts_hint")));
    expect(on.onScripts).toHaveBeenCalled();
  });

  it("a page that is not html has no scripts to turn on", () => {
    const { queryByTitle } = mount({ html: false });
    expect(queryByTitle(t("art_scripts_hint"))).toBeNull();
  });

  it("beside a chat there is no links column to open; in the full view there is", () => {
    expect(mount({ compact: true }).queryByTitle(t("art_links_hint"))).toBeNull();
    cleanup();
    expect(mount({ compact: false }).getByTitle(t("art_links_hint"))).toBeTruthy();
  });

  it("what just happened to the page is said in the bar, briefly", () => {
    const { getByText } = mount({ status: "salvo" });
    expect(getByText("salvo")).toBeTruthy();
  });
});

describe("the palette over a page", () => {
  it("offers the tools it was given, and says which is in hand", () => {
    const onTool = vi.fn();
    const { getByLabelText, queryByLabelText } = render(<Palette tool="pen" tools={["select", "pen", "rect", "text"]} onTool={onTool} commenting={false} openComments={0} onComments={vi.fn()} />);
    expect(getByLabelText(t("mk_pen")).getAttribute("aria-pressed")).toBe("true");
    expect(getByLabelText(t("tool_select")).getAttribute("aria-pressed")).toBe("false");
    expect(queryByLabelText(t("tool_hand"))).toBeNull();
    fireEvent.click(getByLabelText(t("mk_rect")));
    expect(onTool).toHaveBeenCalledWith("rect");
  });

  it("a canvas adds the hand", () => {
    const { getByLabelText } = render(<Palette tool="select" tools={["select", "hand", "pen"]} onTool={vi.fn()} commenting={false} openComments={0} onComments={vi.fn()} />);
    expect(getByLabelText(t("tool_hand"))).toBeTruthy();
  });

  it("the comments button opens the column and counts the open ones", () => {
    const onComments = vi.fn();
    const { getByLabelText } = render(<Palette tool="select" tools={["select"]} onTool={vi.fn()} commenting={false} openComments={3} onComments={onComments} />);
    expect(getByLabelText(t("tool_comments")).textContent).toContain("3");
    fireEvent.click(getByLabelText(t("tool_comments")));
    expect(onComments).toHaveBeenCalled();
  });

  it("Talk takes the page to the chat, when there is one to take it to", () => {
    const onTalk = vi.fn();
    const withChat = render(<Palette tool="select" tools={["select"]} onTool={vi.fn()} commenting={false} openComments={0} onComments={vi.fn()} onTalk={onTalk} />);
    fireEvent.click(withChat.getByText(t("tool_talk")));
    expect(onTalk).toHaveBeenCalled();
    cleanup();
    const alone = render(<Palette tool="select" tools={["select"]} onTool={vi.fn()} commenting={false} openComments={0} onComments={vi.fn()} />);
    expect(alone.queryByText(t("tool_talk"))).toBeNull();
  });
});
