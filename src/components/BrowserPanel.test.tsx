// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const calls = vi.hoisted(() => ({ list: [] as string[], marking: [] as boolean[], heard: new Map<string, (e: { payload: unknown }) => void>() }));
vi.mock("../lib/events", () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    calls.heard.set(name, cb);
    return () => calls.heard.delete(name);
  }),
}));
vi.mock("../lib/ipc", () => {
  const note = (name: string) => vi.fn(async () => {
    calls.list.push(name);
    return null;
  });
  return {
    browserOpen: note("open"),
    browserBounds: note("bounds"),
    browserNavigate: note("navigate"),
    browserHistory: note("history"),
    browserUrlNow: vi.fn(async () => null),
    browserClose: note("close"),
    browserHide: note("hide"),
    browserShow: note("show"),
    browserMark: vi.fn(async (on: boolean) => {
      calls.marking.push(on);
      return null;
    }),
    openExternal: note("external"),
  };
});

import BrowserPanel from "./BrowserPanel";
import { marksText } from "../lib/browserMarks";
import { t } from "../lib/i18n";

globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => {
  calls.list = [];
  calls.marking = [];
  calls.heard.clear();
  localStorage.clear();
});
afterEach(cleanup);

const count = (name: string) => calls.list.filter((c) => c === name).length;
/** The panel opens its page one frame after it is on screen. */
const settled = () => new Promise((r) => setTimeout(r, 60));

describe("the browser as a tab of the side panel", () => {
  it("on screen, it opens its page", async () => {
    render(<BrowserPanel />);
    await waitFor(() => expect(count("open")).toBe(1));
  });

  it("mounted behind another tab, it opens nothing: no page appears over what is on screen", async () => {
    render(<BrowserPanel hidden />);
    await settled();
    expect(count("open")).toBe(0);
  });

  it("the first time it comes to the screen, the page opens", async () => {
    const view = render(<BrowserPanel hidden />);
    await settled();
    view.rerender(<BrowserPanel hidden={false} />);
    await waitFor(() => expect(count("open")).toBe(1));
  });

  it("going behind another tab hides the page and does not close it", async () => {
    const view = render(<BrowserPanel />);
    await waitFor(() => expect(count("open")).toBe(1));
    view.rerender(<BrowserPanel hidden />);
    await waitFor(() => expect(count("hide")).toBe(1));
    expect(count("close")).toBe(0);
  });

  it("coming back shows the same page: nothing is opened or loaded again", async () => {
    const view = render(<BrowserPanel />);
    await waitFor(() => expect(count("open")).toBe(1));
    view.rerender(<BrowserPanel hidden />);
    await waitFor(() => expect(count("hide")).toBe(1));
    view.rerender(<BrowserPanel hidden={false} />);
    await waitFor(() => expect(count("show")).toBe(1));
    await settled();
    expect(count("open")).toBe(1);
    expect(count("navigate")).toBe(0);
  });

  it("closing its tab closes the page", async () => {
    const view = render(<BrowserPanel />);
    await waitFor(() => expect(count("open")).toBe(1));
    view.unmount();
    await waitFor(() => expect(count("close")).toBe(1));
  });
});

describe("marking a page of the browser panel", () => {
  const marks = [
    { path: ["#pay"], text: "Pay now", html: '<button id="pay">' },
    { path: ["main[1]", "h1[1]"], text: "Checkout" },
  ];
  /** The shell read the marks the page sent and says so. */
  const shellSays = (payload: unknown) => act(async () => calls.heard.get("hark-browser-marks")?.({ payload }));

  it("turns the marker on and off in the page", async () => {
    const view = render(<BrowserPanel onTalk={vi.fn()} />);
    await waitFor(() => expect(count("open")).toBe(1));
    const mark = view.getByLabelText(t("browser_mark"));
    expect(mark.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(mark);
    await waitFor(() => expect(calls.marking).toEqual([true]));
    expect(mark.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(mark);
    await waitFor(() => expect(calls.marking).toEqual([true, false]));
  });

  it("takes what is marked to the chat's field as text, and stops marking", async () => {
    const onTalk = vi.fn();
    const view = render(<BrowserPanel onTalk={onTalk} />);
    await waitFor(() => expect(count("open")).toBe(1));
    fireEvent.click(view.getByLabelText(t("browser_mark")));
    await waitFor(() => expect(calls.marking).toEqual([true]));
    expect(view.queryByText(t("browser_mark_add", { n: 2 }))).toBeNull();
    await shellSays({ marks });
    fireEvent.click(view.getByText(t("browser_mark_add", { n: 2 })));
    expect(onTalk).toHaveBeenCalledTimes(1);
    const text = onTalk.mock.calls[0][0] as string;
    expect(text).toBe(marksText("https://harkharness.web.app", [{ path: ["#pay"], text: "Pay now", html: '<button id="pay">' }, { path: ["main[1]", "h1[1]"], text: "Checkout", html: null }]));
    await waitFor(() => expect(calls.marking).toEqual([true, false]));
    expect(view.queryByText(t("browser_mark_add", { n: 2 }))).toBeNull();
  });

  it("hears no marks while marking is off", async () => {
    const view = render(<BrowserPanel onTalk={vi.fn()} />);
    await waitFor(() => expect(count("open")).toBe(1));
    await shellSays({ marks });
    expect(view.queryByText(t("browser_mark_add", { n: 2 }))).toBeNull();
  });

  it("has no way to the chat where there is no chat beside it", async () => {
    const view = render(<BrowserPanel />);
    await waitFor(() => expect(count("open")).toBe(1));
    expect(view.queryByLabelText(t("browser_mark"))).toBeNull();
  });
});
