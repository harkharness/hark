// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import CanvasView from "./CanvasView";
import { t } from "../lib/i18n";

globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

const one = `<html><head><meta name="hark-canvas" content="1200x800"></head><body><h1>Tela</h1></body></html>`;
const three = `<html><head></head><body>
<section data-artboard="Resumo">a</section>
<section data-artboard="Lista" data-size="390x844">b</section>
<section data-artboard="Vazio">c</section></body></html>`;

function mount(html: string, over: Partial<React.ComponentProps<typeof CanvasView>> = {}) {
  const onBoard = vi.fn();
  const view = render(<CanvasView title="Tela de cobrança" html={html} scripts={false} tool="select" onBoard={onBoard} {...over} />);
  const frames = () => [...view.container.querySelectorAll("iframe")];
  return { ...view, frames, onBoard };
}

describe("the canvas of a design", () => {
  it("a design with no artboards is one sheet, at its own size", () => {
    const { frames, container } = mount(one);
    expect(frames()).toHaveLength(1);
    expect((container.querySelector(".canvas-sheet") as HTMLElement).style.width).toBe("1200px");
  });

  it("a design with artboards shows them all at once, each under its name", () => {
    const { frames, getByText } = mount(three);
    expect(frames()).toHaveLength(3);
    for (const name of ["Resumo", "Lista", "Vazio"]) expect(getByText(name)).toBeTruthy();
  });

  it("each sheet loads only its own artboard, at the size it says", () => {
    const { frames } = mount(three);
    const second = frames()[1];
    expect(second.getAttribute("srcdoc")).toContain(`data-hark-on data-artboard="Lista"`);
    expect(second.style.width).toBe("390px");
    expect(second.style.height).toBe("844px");
  });

  it("a click on an artboard's name opens it alone, and says which", () => {
    const { getByText, frames, onBoard } = mount(three);
    fireEvent.click(getByText("Lista"));
    expect(frames()).toHaveLength(1);
    expect(frames()[0].getAttribute("srcdoc")).toContain(`data-hark-on data-artboard="Lista"`);
    expect(onBoard).toHaveBeenLastCalledWith(1, "Lista");
  });

  it("alone, the arrows go to the next and the previous artboard, and the grid brings them all back", () => {
    const { getByText, getByTitle, frames, onBoard } = mount(three);
    fireEvent.click(getByText("Resumo"));
    fireEvent.click(getByTitle(t("canvas_next")));
    expect(frames()[0].getAttribute("srcdoc")).toContain(`data-artboard="Lista"`);
    fireEvent.click(getByTitle(t("canvas_prev")));
    expect(frames()[0].getAttribute("srcdoc")).toContain(`data-artboard="Resumo"`);
    fireEvent.click(getByTitle(t("canvas_all")));
    expect(frames()).toHaveLength(3);
    expect(onBoard).toHaveBeenLastCalledWith(null, null);
  });

  it("the frames run no script unless the person turned scripts on", () => {
    expect(mount(three).frames().every((f) => f.getAttribute("sandbox") === "")).toBe(true);
    cleanup();
    const on = mount(one, { scripts: true });
    expect(on.frames()[0].getAttribute("sandbox")).toBe("allow-scripts");
  });

  it("says how close it is, and + and - walk through round zooms", () => {
    const { getByTitle, container } = mount(one);
    const label = () => container.querySelector(".canvas-zoom-value")?.textContent;
    fireEvent.click(getByTitle(t("canvas_real")));
    expect(label()).toBe("100%");
    fireEvent.click(getByTitle(t("canvas_closer")));
    expect(label()).toBe("150%");
    fireEvent.click(getByTitle(t("canvas_farther")));
    fireEvent.click(getByTitle(t("canvas_farther")));
    expect(label()).toBe("75%");
  });

  it("with scripts off nothing in the page answers a click, so the whole sheet is a handle to drag by", () => {
    const { container } = mount(one);
    expect(container.querySelector(".canvas-shield")).toBeTruthy();
  });

  it("with scripts on the page is left to the pointer, until the hand is picked", () => {
    const select = mount(one, { scripts: true, tool: "select" });
    expect(select.container.querySelector(".canvas-shield")).toBeNull();
    cleanup();
    const hand = mount(one, { scripts: true, tool: "hand" });
    expect(hand.container.querySelector(".canvas-shield")).toBeTruthy();
  });

  it("all artboards at once are for looking: each is a handle, whatever the tool", () => {
    const { container } = mount(three, { scripts: true, tool: "select" });
    expect(container.querySelectorAll(".canvas-shield")).toHaveLength(3);
  });

  it("dragging the sheet moves it", () => {
    const { container } = mount(one);
    const board = container.querySelector(".canvas-board") as HTMLElement;
    const sheet = container.querySelector(".canvas-world") as HTMLElement;
    const before = sheet.style.transform;
    fireEvent.mouseDown(container.querySelector(".canvas-shield")!, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.mouseMove(window, { clientX: 160, clientY: 130 });
    fireEvent.mouseUp(window);
    expect(sheet.style.transform).not.toBe(before);
    expect(sheet.style.transform).toContain("60px");
    expect(board).toBeTruthy();
  });

  it("what is drawn over the page is drawn over the artboard on screen, in its pixels", () => {
    const overlay = vi.fn(() => <i data-testid="marks" />);
    const { getByText, getAllByTestId } = mount(three, { overlay });
    // All at once: nothing is drawn over, the sheets are only looked at.
    expect(overlay).not.toHaveBeenCalled();
    fireEvent.click(getByText("Lista"));
    expect(getAllByTestId("marks")).toHaveLength(1);
    expect(overlay).toHaveBeenLastCalledWith({ w: 390, h: 844 });
  });
});
