// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { t } from "../lib/i18n";
import type { PageDraft } from "../lib/pageDraft";

// Every way out of the window, watched: a draft must use none of them.
const ipc = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../lib/ipc", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(
    Object.keys(real).map((name) => [
      name,
      (...args: unknown[]) => {
        ipc.calls.push(`${name}(${JSON.stringify(args)})`);
        return Promise.resolve();
      },
    ]),
  );
});

import DraftPreview, { CALM_MS, useHeldDraft } from "./DraftPreview";

beforeEach(() => {
  vi.useFakeTimers();
  ipc.calls.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const html = (text: string, done = false): PageDraft => ({ space: "casa", path: "home.html", text, done });
const md = (text: string, done = false): PageDraft => ({ space: "casa", path: "guia.md", text, done });
const frames = (c: HTMLElement) => Array.from(c.querySelectorAll("iframe"));
const front = (c: HTMLElement) => c.querySelector("iframe.front") as HTMLIFrameElement;
const back = (c: HTMLElement) => c.querySelector("iframe.back") as HTMLIFrameElement;

describe("a page while it is written", () => {
  it("says it is being written, and how much there is", () => {
    const { getByRole, getByText } = render(<DraftPreview draft={html("x".repeat(5000))} />);
    expect(getByRole("status").textContent).toBe(t("draft_writing"));
    expect(getByText(t("draft_size", { n: 5 }))).toBeTruthy();
  });

  it("whole but not saved yet says so: the write may still wait to be allowed", () => {
    const { getByRole } = render(<DraftPreview draft={html("<h1>Olá</h1>", true)} />);
    expect(getByRole("status").textContent).toBe(t("draft_written"));
  });

  it("html goes into frames where nothing runs and nothing reaches the app", () => {
    const { container } = render(<DraftPreview draft={html("<h1>Olá</h1><script>parent.postMessage('x','*')</script>")} />);
    expect(frames(container)).toHaveLength(2);
    for (const frame of frames(container)) {
      // Present and empty: every restriction on. No allow-scripts, no
      // allow-same-origin, no allow-forms, no allow-popups.
      expect(frame.getAttribute("sandbox")).toBe("");
      expect(frame.getAttribute("src")).toBeNull();
    }
    expect(front(container).getAttribute("srcdoc")).toContain("<h1>Olá</h1>");
    // Never set as the window's own html.
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
  });

  it("a tag still being written is not shown yet", () => {
    const { container } = render(<DraftPreview draft={html("<h1>Olá</h1><p cla")} />);
    expect(front(container).getAttribute("srcdoc")).toBe("<h1>Olá</h1>");
  });

  it("the page's own dressing is the one a saved page gets", () => {
    const { container } = render(<DraftPreview draft={html("<h1>Olá</h1>")} prepare={(h) => `<style>p{}</style>${h}`} />);
    expect(front(container).getAttribute("srcdoc")).toBe("<style>p{}</style><h1>Olá</h1>");
  });

  it("more text is loaded behind and takes the front when ready: the frames stay", () => {
    const { container, rerender } = render(<DraftPreview draft={html("<h1>Um</h1>")} />);
    const [a, b] = frames(container);
    rerender(<DraftPreview draft={html("<h1>Um</h1><p>dois</p>")} />);
    // Not at once: at a calm pace.
    expect(back(container).getAttribute("srcdoc")).toBe("");
    act(() => void vi.advanceTimersByTime(CALM_MS));
    expect(back(container)).toBe(b);
    expect(b.getAttribute("srcdoc")).toBe("<h1>Um</h1><p>dois</p>");
    // Still the old one in front until the new one is drawn.
    expect(front(container)).toBe(a);
    act(() => void fireEvent.load(b));
    expect(front(container)).toBe(b);
    // The same two frames, never a new one.
    expect(frames(container)).toEqual([a, b]);
  });

  it("text that comes faster than the page can be drawn is drawn once, the newest", () => {
    const { container, rerender } = render(<DraftPreview draft={html("<p>1</p>")} />);
    const [a, b] = frames(container);
    rerender(<DraftPreview draft={html("<p>1</p><p>2</p>")} />);
    act(() => void vi.advanceTimersByTime(CALM_MS));
    // Two more arrive while the second is still loading.
    rerender(<DraftPreview draft={html("<p>1</p><p>2</p><p>3</p>")} />);
    rerender(<DraftPreview draft={html("<p>1</p><p>2</p><p>3</p><p>4</p>")} />);
    act(() => void vi.advanceTimersByTime(CALM_MS));
    expect(a.getAttribute("srcdoc")).toBe("<p>1</p>");
    act(() => void fireEvent.load(b));
    act(() => void vi.advanceTimersByTime(CALM_MS));
    expect(a.getAttribute("srcdoc")).toBe("<p>1</p><p>2</p><p>3</p><p>4</p>");
    act(() => void fireEvent.load(a));
    expect(front(container)).toBe(a);
  });

  it("a frame that never says it loaded is shown anyway", () => {
    const { container, rerender } = render(<DraftPreview draft={html("<p>1</p>")} />);
    const [, b] = frames(container);
    rerender(<DraftPreview draft={html("<p>1</p><p>2</p>")} />);
    act(() => void vi.advanceTimersByTime(CALM_MS + 2000));
    expect(front(container)).toBe(b);
  });

  it("markdown is drawn as text, and a link in it opens nothing", () => {
    const { container, getByText } = render(<DraftPreview draft={md("# Guia\n\n[abrir](https://exemplo.test/x)")} />);
    expect(frames(container)).toHaveLength(0);
    expect(container.querySelector("h1")?.textContent).toBe("Guia");
    fireEvent.click(getByText("abrir"));
    expect(ipc.calls).toEqual([]);
  });

  it("a page that is data shows nothing half written", () => {
    const { container } = render(<DraftPreview draft={{ space: "casa", path: "custos.sheet.json", text: '{"tabs":[', done: false }} />);
    expect(container.innerHTML).toBe("");
  });

  it("the saved page is one click away, and the way back too", () => {
    const onSaved = vi.fn();
    const { getByText, container, rerender } = render(<DraftPreview draft={html("<h1>Olá</h1>")} onSaved={onSaved} />);
    fireEvent.click(getByText(t("draft_show_saved")));
    expect(onSaved).toHaveBeenCalledTimes(1);
    rerender(<DraftPreview draft={html("<h1>Olá</h1>")} onSaved={onSaved} saved />);
    // Only the label stays over the saved page.
    expect(frames(container)).toHaveLength(0);
    expect(getByText(t("draft_show_preview"))).toBeTruthy();
  });

  it("writes nothing and calls nothing, from the first piece to the last", () => {
    const { rerender, unmount } = render(<DraftPreview draft={html("<h1>Um")} />);
    rerender(<DraftPreview draft={html("<h1>Um</h1><p>dois</p>")} />);
    act(() => void vi.advanceTimersByTime(CALM_MS * 4));
    rerender(<DraftPreview draft={html("<h1>Um</h1><p>dois</p>", true)} />);
    act(() => void vi.advanceTimersByTime(CALM_MS * 4));
    rerender(<DraftPreview draft={md("# Um\n\ndois", true)} />);
    act(() => void vi.advanceTimersByTime(CALM_MS * 4));
    unmount();
    expect(ipc.calls).toEqual([]);
  });
});

describe("the draft a page tab shows", () => {
  const page1 = { text: "old" };
  const page2 = { text: "new" };

  it("is the draft while the page is written", () => {
    const d = md("# Um");
    const { result } = renderHook(({ draft, page }) => useHeldDraft(draft, page), { initialProps: { draft: d as PageDraft | null, page: page1 as unknown } });
    expect(result.current).toBe(d);
  });

  it("stays when the write lands, until the page is read again", () => {
    const d = md("# Um", true);
    const { result, rerender } = renderHook(({ draft, page }) => useHeldDraft(draft, page), { initialProps: { draft: d as PageDraft | null, page: page1 as unknown } });
    rerender({ draft: null, page: page1 });
    // The old page does not flash back.
    expect(result.current).toBe(d);
    rerender({ draft: null, page: page2 });
    expect(result.current).toBeNull();
  });

  it("goes by itself when no page comes: a write given up leaves the saved page", () => {
    const d = md("# Um");
    const { result, rerender } = renderHook(({ draft, page }) => useHeldDraft(draft, page), { initialProps: { draft: d as PageDraft | null, page: page1 as unknown } });
    rerender({ draft: null, page: page1 });
    expect(result.current).toBe(d);
    act(() => void vi.advanceTimersByTime(2000));
    expect(result.current).toBeNull();
  });

  it("shows nothing where nothing was written", () => {
    const { result } = renderHook(() => useHeldDraft(null, page1));
    expect(result.current).toBeNull();
  });
});
