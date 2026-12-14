// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("../lib/ipc", () => ({}));

import { DeckViewer } from "./Artifacts";
import { t } from "../lib/i18n";

class Observer {
  observe() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Observer });
afterEach(cleanup);

const deck = `<body><section class="slide"><h1>A</h1></section><section class="slide"><h1>B</h1></section><section class="slide"><h1>C</h1></section></body>`;
const stage = (container: HTMLElement) => container.querySelector(".art-stage-frame") as HTMLIFrameElement;
/** The deck's frame says which slide it shows. */
function frameSays(container: HTMLElement, at: number) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { hark: "slide", at, count: 3 }, source: stage(container).contentWindow }));
  });
}

describe("a deck's slides changed by hand", () => {
  it("the plus writes the file with a slide after the one on screen, and the changed deck opens on it", async () => {
    const written: string[] = [];
    const onEdit = vi.fn(async (html: string) => { written.push(html); });
    const { container, getByLabelText, getByText, rerender } = render(<DeckViewer title="Rollout" html={deck} scripts onStripPager={async () => {}} onEdit={onEdit} />);
    frameSays(container, 1);
    expect(getByText("2 / 3")).toBeTruthy();
    fireEvent.click(getByLabelText(t("deck_slide_add_here")));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(written[0]).toBe(`<body><section class="slide"><h1>A</h1></section><section class="slide"><h1>B</h1></section><section class="slide"><h2>${t("deck_slide_title")}</h2></section><section class="slide"><h1>C</h1></section></body>`);
    // The file comes back changed; the frame starts over at its first slide and is sent to the new one.
    rerender(<DeckViewer title="Rollout" html={written[0]} scripts onStripPager={async () => {}} onEdit={onEdit} />);
    const post = vi.spyOn(stage(container).contentWindow as Window, "postMessage");
    frameSays(container, 0);
    expect(post).toHaveBeenCalledWith({ hark: "slide", n: 2 }, "*");
    frameSays(container, 2);
    expect(getByText("3 / 4")).toBeTruthy();
  });

  it("the thumbnails' menu moves a slide in the file", () => {
    const onEdit = vi.fn(async () => {});
    const { getByLabelText, getByText } = render(<DeckViewer title="Rollout" html={deck} scripts onStripPager={async () => {}} onEdit={onEdit} />);
    fireEvent.click(getByText(t("deck_strip")));
    fireEvent.click(getByLabelText(t("deck_slide_menu", { n: 1 })));
    fireEvent.click(getByText(t("deck_slide_later")));
    expect(onEdit).toHaveBeenCalledWith(`<body><section class="slide"><h1>B</h1></section><section class="slide"><h1>A</h1></section><section class="slide"><h1>C</h1></section></body>`);
  });

  it("a deck whose file and screen count slides differently is shown but not changed", () => {
    // Two marked divs are what the frame turns; the text finds one section.
    const odd = `<body><div data-slide><h1>A</h1></div><div data-slide><h1>B</h1></div><section>aside</section></body>`;
    const { queryByLabelText, container, getByText } = render(<DeckViewer title="Odd" html={odd} scripts onStripPager={async () => {}} onEdit={async () => {}} />);
    expect(queryByLabelText(t("deck_slide_add_here"))).toBeNull();
    fireEvent.click(getByText(t("deck_strip")));
    expect(container.querySelector(".art-strip-more")).toBeNull();
  });

  it("without a way to write, or with scripts off, there is nothing to change the slides with", () => {
    const { queryByLabelText, rerender } = render(<DeckViewer title="Rollout" html={deck} scripts onStripPager={async () => {}} />);
    expect(queryByLabelText(t("deck_slide_add_here"))).toBeNull();
    rerender(<DeckViewer title="Rollout" html={deck} scripts={false} onStripPager={async () => {}} onEdit={async () => {}} />);
    expect(queryByLabelText(t("deck_slide_add_here"))).toBeNull();
  });
});
