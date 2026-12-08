// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import PieceLayer, { type ElementAnchor } from "./PieceLayer";

let frame: HTMLIFrameElement;
let post: ReturnType<typeof vi.fn>;
const ref = () => ({ current: frame });

beforeEach(() => {
  frame = document.createElement("iframe");
  document.body.appendChild(frame);
  post = vi.fn();
  frame.contentWindow!.postMessage = post as unknown as Window["postMessage"];
});
afterEach(() => {
  cleanup();
  frame.remove();
});

/** What the layer last asked the frame, of one kind. */
const asked = (kind: string) => post.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((m) => m.hark === kind).pop()!;
/** The frame answers (or something else pretends to). */
const say = (data: unknown, source: Window | null = frame.contentWindow) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data, source }));
    await Promise.resolve();
  });

const button = { path: ["Resumo", "Botão primário"], text: "Pagar agora", html: '<button class="btn">', box: { x: 600, y: 400, w: 150, h: 40 } };
const card = { path: ["Resumo"], text: "Resumo Pagar agora", html: "<section data-part>", box: { x: 500, y: 300, w: 400, h: 300 } };
const anchor = (over: Partial<ElementAnchor> = {}): ElementAnchor => ({ kind: "element", path: ["Resumo", "Total"], text: "R$ 120", html: "<b>", x: 40, y: 900, w: 80, h: 20, ...over });

describe("the layer that picks a piece of a page", () => {
  it("asks the frame what is under the pointer and draws what it says", async () => {
    const { container } = render(<PieceLayer frame={ref()} picking marks={[]} pending={null} onPick={vi.fn()} />);
    const layer = container.querySelector(".piece-layer")!;
    fireEvent.mouseMove(layer, { clientX: 620, clientY: 410 });
    const q = asked("pick");
    expect(q).toMatchObject({ x: 620, y: 410, up: 0 });
    await say({ hark: "pick", id: q.id, piece: button });
    const hover = container.querySelector<HTMLElement>(".piece-hover")!;
    expect(hover.style.left).toBe("600px");
    expect(hover.style.width).toBe("150px");
    expect(hover.textContent).toContain("Resumo › Botão primário");
  });

  it("hears only its own frame", async () => {
    const { container } = render(<PieceLayer frame={ref()} picking marks={[]} pending={null} onPick={vi.fn()} />);
    fireEvent.mouseMove(container.querySelector(".piece-layer")!, { clientX: 10, clientY: 10 });
    const q = asked("pick");
    // The same words from another window (the app's own, another frame) are not the page's.
    await say({ hark: "pick", id: q.id, piece: button }, window);
    expect(container.querySelector(".piece-hover")).toBeNull();
  });

  it("selects on a click, and climbs to the piece around on a click on the same piece", async () => {
    const onPick = vi.fn();
    const { container } = render(<PieceLayer frame={ref()} picking marks={[]} pending={null} onPick={onPick} />);
    const layer = container.querySelector(".piece-layer")!;
    fireEvent.click(layer, { clientX: 620, clientY: 410 });
    await say({ hark: "pick", id: asked("pick").id, piece: { ...button, text: "Pagar\nagora\u202e" } });
    // What the page said went through the guard before it left the layer.
    expect(onPick).toHaveBeenLastCalledWith({ path: ["Resumo", "Botão primário"], text: "Pagar agora", html: '<button class="btn">', x: 600, y: 400, w: 150, h: 40 });
    // The same piece again: the one around it.
    fireEvent.click(layer, { clientX: 700, clientY: 420 });
    expect(asked("pick")).toMatchObject({ x: 700, y: 420, up: 0 });
    await say({ hark: "pick", id: asked("pick").id, piece: button });
    expect(asked("pick")).toMatchObject({ x: 700, y: 420, up: 1 });
    await say({ hark: "pick", id: asked("pick").id, piece: card });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ path: ["Resumo"], x: 500 }));
    // Another piece, even inside what is selected: that piece, not a climb.
    const total = { path: ["Resumo", "Total"], text: "R$ 120", html: "<b>", box: { x: 520, y: 320, w: 80, h: 20 } };
    fireEvent.click(layer, { clientX: 530, clientY: 325 });
    await say({ hark: "pick", id: asked("pick").id, piece: total });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ path: ["Resumo", "Total"] }));
    expect(onPick).toHaveBeenCalledTimes(3);
  });

  it("goes back to the piece under the pointer when there is nothing further around", async () => {
    const onPick = vi.fn();
    const { container } = render(<PieceLayer frame={ref()} picking marks={[]} pending={null} onPick={onPick} />);
    const layer = container.querySelector(".piece-layer")!;
    fireEvent.click(layer, { clientX: 620, clientY: 410 });
    await say({ hark: "pick", id: asked("pick").id, piece: button });
    fireEvent.click(layer, { clientX: 620, clientY: 410 });
    await say({ hark: "pick", id: asked("pick").id, piece: button });
    await say({ hark: "pick", id: asked("pick").id, piece: card });
    // The top: the frame answers with the same piece however far up it is asked.
    fireEvent.click(layer, { clientX: 620, clientY: 410 });
    await say({ hark: "pick", id: asked("pick").id, piece: button });
    await say({ hark: "pick", id: asked("pick").id, piece: card });
    expect(onPick.mock.calls.map((c) => (c[0] as { path: string[] }).path.join("/"))).toEqual(["Resumo/Botão primário", "Resumo", "Resumo/Botão primário"]);
  });

  it("keeps a piece where the page is, by the page's scroll", async () => {
    const onPick = vi.fn();
    const { container } = render(<PieceLayer frame={ref()} picking marks={[]} pending={null} onPick={onPick} />);
    await say({ hark: "view", sx: 0, sy: 250 });
    fireEvent.click(container.querySelector(".piece-layer")!, { clientX: 620, clientY: 410 });
    await say({ hark: "pick", id: asked("pick").id, piece: button });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ x: 600, y: 650 }));
  });

  it("draws a comment's piece where the frame finds it, and where it was when it is gone", async () => {
    const onPickMark = vi.fn();
    const marks = [
      { id: "c1", n: 1, anchor: anchor() },
      { id: "c2", n: 2, anchor: anchor({ path: ["Sumiu"], text: null, y: 300 }) },
    ];
    const { container } = render(<PieceLayer frame={ref()} picking={false} marks={marks} pending={null} onPick={vi.fn()} onPickMark={onPickMark} />);
    await say({ hark: "view", sx: 0, sy: 100 });
    const asks = post.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((m) => m.hark === "locate");
    const one = asks.filter((m) => (m.path as string[])[0] === "Resumo").pop()!;
    const two = asks.filter((m) => (m.path as string[])[0] === "Sumiu").pop()!;
    expect(one).toMatchObject({ path: ["Resumo", "Total"], text: "R$ 120" });
    await say({ hark: "locate", id: one.id, box: { x: 44, y: 760, w: 80, h: 20 } });
    await say({ hark: "locate", id: two.id, box: null });
    const drawn = [...container.querySelectorAll<HTMLElement>(".piece-mark")];
    expect(drawn).toHaveLength(2);
    expect(drawn[0].style.top).toBe("760px");
    expect(drawn[0].className).not.toContain("orphan");
    expect(drawn[0].textContent).toBe("1");
    // Gone from the page: where it was (300 on the page, 100 scrolled), and said so.
    expect(drawn[1].className).toContain("orphan");
    expect(drawn[1].style.top).toBe("200px");
    fireEvent.click(drawn[1]);
    expect(onPickMark).toHaveBeenCalledWith(marks[1]);
  });

  it("does not take the pointer when no piece is being picked", () => {
    const { container } = render(<PieceLayer frame={ref()} picking={false} marks={[]} pending={null} onPick={vi.fn()} />);
    const layer = container.querySelector(".piece-layer")!;
    expect(layer.className).not.toContain("picking");
    fireEvent.mouseMove(layer, { clientX: 5, clientY: 5 });
    fireEvent.click(layer, { clientX: 5, clientY: 5 });
    expect(post.mock.calls.filter((c) => (c[0] as { hark?: string }).hark === "pick")).toHaveLength(0);
  });
});
