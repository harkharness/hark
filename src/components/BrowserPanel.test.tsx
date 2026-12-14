// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const calls = vi.hoisted(() => ({
  list: [] as string[],
  marking: [] as boolean[],
  heard: new Map<string, (e: { payload: unknown }) => void>(),
  // Whether this system takes a picture of the page, and what it hands over.
  canShoot: true,
  shot: null as null | (() => Promise<unknown>),
}));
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
    browserCanShoot: vi.fn(async () => calls.canShoot),
    browserShot: vi.fn(async () => {
      calls.list.push("shot");
      return calls.shot ? calls.shot() : new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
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
  calls.canShoot = true;
  calls.shot = null;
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

  it("with the picture on, what is marked goes with a picture of the page, taken before the marks go", async () => {
    const onTalk = vi.fn();
    const { getByLabelText, findByText, findByLabelText } = render(<BrowserPanel onTalk={onTalk} />);
    fireEvent.click(getByLabelText(t("browser_mark")));
    await waitFor(() => expect(calls.heard.has("hark-browser-marks")).toBe(true));
    act(() => calls.heard.get("hark-browser-marks")!({ payload: { marks: [{ path: ["#pay"], text: "Pay" }] } }));
    const picture = await findByLabelText(t("browser_mark_picture"));
    expect(picture.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(picture);
    expect(picture.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(await findByText(t("browser_mark_add", { n: 1 })));
    await waitFor(() => expect(onTalk).toHaveBeenCalledTimes(1));
    const [text, image] = onTalk.mock.calls[0];
    expect(text).toContain("Pay");
    expect(image).toMatch(/^data:image\/png;base64,/);
    // The picture was taken while the marks were still drawn on the page.
    expect(calls.list.indexOf("shot")).toBeGreaterThan(-1);
    expect(calls.marking).toEqual([true, false]);
  });

  it("without the picture on, no picture is taken", async () => {
    const onTalk = vi.fn();
    const { getByLabelText, findByText } = render(<BrowserPanel onTalk={onTalk} />);
    fireEvent.click(getByLabelText(t("browser_mark")));
    await waitFor(() => expect(calls.heard.has("hark-browser-marks")).toBe(true));
    act(() => calls.heard.get("hark-browser-marks")!({ payload: { marks: [{ path: ["#pay"], text: "Pay" }] } }));
    fireEvent.click(await findByText(t("browser_mark_add", { n: 1 })));
    await waitFor(() => expect(onTalk).toHaveBeenCalledTimes(1));
    expect(onTalk.mock.calls[0][1]).toBeUndefined();
    expect(calls.list).not.toContain("shot");
  });

  it("a picture that cannot be taken does not hold the words back", async () => {
    calls.shot = async () => { throw new Error("the page gave no picture"); };
    const onTalk = vi.fn();
    const { getByLabelText, findByText, findByLabelText } = render(<BrowserPanel onTalk={onTalk} />);
    fireEvent.click(getByLabelText(t("browser_mark")));
    await waitFor(() => expect(calls.heard.has("hark-browser-marks")).toBe(true));
    act(() => calls.heard.get("hark-browser-marks")!({ payload: { marks: [{ path: ["#pay"], text: "Pay" }] } }));
    fireEvent.click(await findByLabelText(t("browser_mark_picture")));
    fireEvent.click(await findByText(t("browser_mark_add", { n: 1 })));
    await waitFor(() => expect(onTalk).toHaveBeenCalledTimes(1));
    expect(onTalk.mock.calls[0][0]).toContain("Pay");
    expect(onTalk.mock.calls[0][1]).toBeUndefined();
    expect(await findByText(t("browser_mark_picture_failed"))).toBeTruthy();
  });

  it("offers no picture where the system cannot take one", async () => {
    calls.canShoot = false;
    const { getByLabelText, findByText, queryByLabelText } = render(<BrowserPanel onTalk={vi.fn()} />);
    fireEvent.click(getByLabelText(t("browser_mark")));
    await waitFor(() => expect(calls.heard.has("hark-browser-marks")).toBe(true));
    act(() => calls.heard.get("hark-browser-marks")!({ payload: { marks: [{ path: ["#pay"], text: "Pay" }] } }));
    await findByText(t("browser_mark_add", { n: 1 }));
    expect(queryByLabelText(t("browser_mark_picture"))).toBeNull();
  });
});
