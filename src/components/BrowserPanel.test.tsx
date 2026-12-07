// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

const calls = vi.hoisted(() => ({ list: [] as string[] }));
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
    openExternal: note("external"),
  };
});

import BrowserPanel from "./BrowserPanel";

globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => {
  calls.list = [];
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
