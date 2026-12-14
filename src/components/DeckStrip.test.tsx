// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import DeckStrip from "./DeckStrip";
import { t } from "../lib/i18n";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const edit = () => ({ add: vi.fn(), duplicate: vi.fn(), remove: vi.fn(), move: vi.fn() });
const doc = "<body><section>A</section><section>B</section><section>C</section></body>";
const drag = () => ({ dataTransfer: { setData: vi.fn(), effectAllowed: "", dropEffect: "" } });
/** A drag event with the pointer at `x`: jsdom's drag events carry no place of their own. */
function dragAt(kind: "dragOver" | "drop", el: Element, x: number) {
  const ev = createEvent[kind](el, drag());
  Object.defineProperty(ev, "clientX", { value: x });
  fireEvent(el, ev);
}

describe("the deck's thumbnails", () => {
  it("show one per slide, light the one on screen and go where they are clicked", () => {
    const onGo = vi.fn();
    const { container, getByTitle } = render(<DeckStrip title="Rollout" doc={doc} count={3} at={1} onGo={onGo} />);
    const slides = container.querySelectorAll(".art-strip-slide");
    expect(slides.length).toBe(3);
    expect(slides[1].className).toContain("on");
    expect(slides[0].className).not.toContain("on");
    fireEvent.click(getByTitle(t("deck_go", { n: 3 })));
    expect(onGo).toHaveBeenCalledWith(2);
    // A deck that cannot be changed by hand has nothing to change it with.
    expect(container.querySelector(".art-strip-more")).toBeNull();
    expect(container.querySelector(".art-strip-add")).toBeNull();
    expect((slides[0] as HTMLElement).draggable).toBe(false);
  });

  it("a slide's menu adds after it, copies it, moves it and removes it", () => {
    const e = edit();
    const { getByLabelText, getByText, queryByRole } = render(<DeckStrip title="Rollout" doc={doc} count={3} at={0} onGo={() => {}} edit={e} />);
    const open = () => fireEvent.click(getByLabelText(t("deck_slide_menu", { n: 2 })));
    open();
    fireEvent.click(getByText(t("deck_slide_add")));
    expect(e.add).toHaveBeenCalledWith(1);
    expect(queryByRole("menu")).toBeNull();
    open();
    fireEvent.click(getByText(t("deck_slide_duplicate")));
    expect(e.duplicate).toHaveBeenCalledWith(1);
    open();
    fireEvent.click(getByText(t("deck_slide_earlier")));
    expect(e.move).toHaveBeenLastCalledWith(1, 0);
    open();
    fireEvent.click(getByText(t("deck_slide_later")));
    expect(e.move).toHaveBeenLastCalledWith(1, 2);
    open();
    fireEvent.click(getByText(t("deck_slide_remove")));
    expect(e.remove).toHaveBeenCalledWith(1);
  });

  it("the menu does not offer what cannot be done, and escape closes it", () => {
    const e = edit();
    const { getByLabelText, getByText, queryByRole, rerender } = render(<DeckStrip title="Rollout" doc={doc} count={3} at={0} onGo={() => {}} edit={e} />);
    fireEvent.click(getByLabelText(t("deck_slide_menu", { n: 1 })));
    expect((getByText(t("deck_slide_earlier")).closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect((getByText(t("deck_slide_later")).closest("button") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    fireEvent.click(getByLabelText(t("deck_slide_menu", { n: 3 })));
    expect((getByText(t("deck_slide_later")).closest("button") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    // The last slide of a deck stays.
    rerender(<DeckStrip title="Rollout" doc={doc} count={1} at={0} onGo={() => {}} edit={e} />);
    fireEvent.click(getByLabelText(t("deck_slide_menu", { n: 1 })));
    expect((getByText(t("deck_slide_remove")).closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("a right click on a thumbnail opens the same menu", () => {
    const { container, getByRole } = render(<DeckStrip title="Rollout" doc={doc} count={3} at={0} onGo={() => {}} edit={edit()} />);
    fireEvent.contextMenu(container.querySelectorAll(".art-strip-slide")[2]);
    expect(getByRole("menu")).toBeTruthy();
  });

  it("the plus at the end adds a slide after the one on screen", () => {
    const e = edit();
    const { getByLabelText } = render(<DeckStrip title="Rollout" doc={doc} count={3} at={1} onGo={() => {}} edit={e} />);
    fireEvent.click(getByLabelText(t("deck_slide_add_here")));
    expect(e.add).toHaveBeenCalledWith(1);
  });

  it("a thumbnail dragged over another shows where it would land and moves there", () => {
    const e = edit();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, width: 100, top: 0, height: 60, right: 100, bottom: 60, x: 0, y: 0, toJSON: () => ({}) });
    const { container } = render(<DeckStrip title="Rollout" doc={doc} count={3} at={0} onGo={() => {}} edit={e} />);
    const slides = container.querySelectorAll(".art-strip-slide");
    // The third, let go on the left half of the first: it becomes the first.
    fireEvent.dragStart(slides[2], drag());
    dragAt("dragOver", slides[0], 20);
    expect(slides[0].className).toContain("drop-before");
    dragAt("drop", slides[0], 20);
    expect(e.move).toHaveBeenLastCalledWith(2, 0);
    expect(slides[0].className).not.toContain("drop-before");
    // The first, let go on the right half of the second: it becomes the second.
    fireEvent.dragStart(slides[0], drag());
    dragAt("dragOver", slides[1], 80);
    expect(slides[1].className).toContain("drop-after");
    dragAt("drop", slides[1], 80);
    expect(e.move).toHaveBeenLastCalledWith(0, 1);
    // Let go where it already is: nothing to move.
    e.move.mockClear();
    fireEvent.dragStart(slides[1], drag());
    dragAt("dragOver", slides[1], 80);
    dragAt("drop", slides[1], 80);
    fireEvent.dragStart(slides[1], drag());
    dragAt("dragOver", slides[2], 20);
    dragAt("drop", slides[2], 20);
    expect(e.move).not.toHaveBeenCalled();
  });
});
