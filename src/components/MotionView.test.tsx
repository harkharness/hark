// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import MotionView from "./MotionView";
import { t } from "../lib/i18n";

const PAGE = `<!doctype html><html><head><meta name="hark-kind" content="motion"></head><body>
<section data-scene="One" data-duration="5"></section>
<section data-scene="Two" data-duration="5.5" data-todo></section>
<section data-scene="Three" data-duration="6"></section>
</body></html>`;

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

/** The viewer with its frame's ear replaced, and a way to speak as the frame. */
function mount(props: Partial<Parameters<typeof MotionView>[0]> = {}) {
  const view = render(<MotionView title="Launch" html={PAGE} nonce="n0nce" {...props} />);
  const frame = view.container.querySelector("iframe") as HTMLIFrameElement;
  const heard = vi.fn();
  Object.defineProperty(frame, "contentWindow", { value: { postMessage: heard }, configurable: true });
  const from = (source: unknown, data: unknown) => act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })));
  return { ...view, frame, heard, frameSays: (data: unknown) => from(frame.contentWindow, data), strangerSays: (data: unknown) => from(window, data) };
}

describe("the motion viewer", () => {
  it("loads the page guarded, with Hark's player as the only script", () => {
    const { frame } = mount();
    const doc = frame.getAttribute("srcdoc")!;
    expect(doc).toContain(`script-src 'nonce-n0nce'`);
    expect(doc).toContain('<script nonce="n0nce" data-hark-motion>');
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  });

  it("lists the scenes with their seconds, and shows the time and the scene the frame reports", () => {
    const { getByText, frameSays, container } = mount();
    expect(getByText("0:00 / 0:16")).toBeTruthy();
    expect(getByText(t("motion_scene_of", { n: 1, total: 3 }))).toBeTruthy();
    expect([...container.querySelectorAll(".motion-scene-name")].map((e) => e.textContent)).toEqual(["One", "Two", "Three"]);
    expect(container.querySelectorAll(".motion-scene.todo").length).toBe(1);
    frameSays({ hark: "motion", t: 11, total: 16.5, scene: 2, count: 3, playing: true });
    expect(getByText("0:11 / 0:16")).toBeTruthy();
    expect(getByText(t("motion_scene_of", { n: 3, total: 3 }))).toBeTruthy();
    expect(container.querySelector(".motion-scene.on .motion-scene-name")!.textContent).toBe("Three");
  });

  it("plays and pauses on Space, unless something is being typed", () => {
    const { heard, frameSays, container } = mount();
    fireEvent.keyDown(document.body, { key: " " });
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: false, do: "play" }, "*");
    frameSays({ hark: "motion", t: 1, playing: true });
    fireEvent.keyDown(document.body, { key: " " });
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: false, do: "pause" }, "*");
    const calls = heard.mock.calls.length;
    // A field takes its own spaces, and a button its own press.
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: " " });
    fireEvent.keyDown(container.querySelector(".motion-scene")!, { key: " " });
    fireEvent.keyDown(document.body, { key: " ", metaKey: true });
    expect(heard.mock.calls.length).toBe(calls);
    field.remove();
  });

  it("asks the frame to play, pause, start over, repeat and jump to a scene", () => {
    const { getByLabelText, getByText, heard, frameSays } = mount();
    fireEvent.click(getByLabelText(t("motion_play")));
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: false, do: "play" }, "*");
    frameSays({ hark: "motion", t: 1, playing: true });
    fireEvent.click(getByLabelText(t("motion_pause")));
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: false, do: "pause" }, "*");
    fireEvent.click(getByLabelText(t("motion_loop")));
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: true, do: "state" }, "*");
    fireEvent.click(getByText("Two"));
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: true, do: "scene", n: 1 }, "*");
    fireEvent.click(getByLabelText(t("motion_restart")));
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: true, do: "seek", t: 0 }, "*");
    fireEvent.change(getByLabelText(t("motion_seek")), { target: { value: "7.5" } });
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: true, do: "seek", t: 7.5 }, "*");
  });

  it("hears only its own frame, and only numbers", () => {
    const { getByText, strangerSays, frameSays } = mount();
    strangerSays({ hark: "motion", t: 11, playing: true });
    expect(getByText("0:00 / 0:16")).toBeTruthy();
    frameSays({ hark: "motion", t: "11", playing: true });
    frameSays({ hark: "motion", t: Number.POSITIVE_INFINITY });
    frameSays("play");
    expect(getByText("0:00 / 0:16")).toBeTruthy();
  });

  it("says which scene is showing, marks the commented ones and offers the page that plays by itself", async () => {
    const onScene = vi.fn();
    const onExport = vi.fn(async () => "exported");
    const { container, getByText, findByText, frameSays } = mount({ onScene, onExport, marked: [2] });
    expect(onScene).toHaveBeenLastCalledWith(0, "One");
    frameSays({ hark: "motion", t: 6, playing: false });
    expect(onScene).toHaveBeenLastCalledWith(1, "Two");
    expect(container.querySelectorAll(".motion-scene")[2].querySelector(".motion-scene-cm")).toBeTruthy();
    expect(container.querySelectorAll(".motion-scene-cm").length).toBe(1);
    fireEvent.click(getByText(t("motion_export")));
    expect(onExport).toHaveBeenCalled();
    expect(await findByText("exported")).toBeTruthy();
  });

  it("plays when it opens, and a page rewritten under it comes back where it was, held", () => {
    const { frame, heard, frameSays } = mount();
    fireEvent.load(frame);
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: false, do: "play" }, "*");
    frameSays({ hark: "motion", t: 7, playing: false });
    fireEvent.load(frame);
    expect(heard).toHaveBeenLastCalledWith({ hark: "motion", loop: false, do: "seek", t: 7 }, "*");
  });

  it("says so when the page has no scene", () => {
    const { getByText, container } = render(<MotionView title="Empty" html="<p>nothing yet</p>" nonce="n0nce" />);
    expect(getByText(t("motion_no_scenes"))).toBeTruthy();
    expect(container.querySelector(".motion-strip")).toBeNull();
  });

  /** A machine's answers, and a film that ends when the test says so. */
  function filmOf(tools: { chrome: boolean; ffmpeg: boolean; os: string }) {
    let progress: (done: number, of: number) => void = () => {};
    let settle: { resolve: (file: string) => void; reject: (why: unknown) => void } = { resolve: () => {}, reject: () => {} };
    const film = {
      tools: vi.fn(async () => tools),
      make: vi.fn((onProgress: (done: number, of: number) => void) => {
        progress = onProgress;
        return new Promise<string>((resolve, reject) => (settle = { resolve, reject }));
      }),
      cancel: vi.fn(),
    };
    return { film, progress: (done: number, of: number) => act(() => progress(done, of)), end: () => settle };
  }

  it("has no film to offer when the shell gave it none", () => {
    const { queryByText } = mount();
    expect(queryByText(t("motion_film"))).toBeNull();
  });

  it("films the page, says how far it is, and where the film was saved", async () => {
    const { film, progress, end } = filmOf({ chrome: true, ffmpeg: true, os: "macos" });
    const { findByText, getByText, queryByText } = mount({ film });
    const button = await findByText(t("motion_film"));
    await act(async () => void fireEvent.click(button));
    expect(film.make).toHaveBeenCalledTimes(1);
    expect(getByText(t("motion_film_progress", { p: 0 }))).toBeTruthy();
    progress(48, 96);
    expect(getByText(t("motion_film_progress", { p: 50 }))).toBeTruthy();
    // A second film is not started over the first.
    fireEvent.click(getByText(t("motion_film_progress", { p: 50 })));
    expect(film.make).toHaveBeenCalledTimes(1);
    await act(async () => end().resolve("/Users/ana/.hark/exports/launch.mp4"));
    expect(getByText(t("motion_film_done", { file: "launch.mp4" }))).toBeTruthy();
    expect(queryByText(t("motion_film_cancel"))).toBeNull();
    expect(getByText(t("motion_film"))).toBeTruthy();
  });

  it("says which program is missing instead of starting a film that cannot be made", async () => {
    const { film } = filmOf({ chrome: true, ffmpeg: false, os: "macos" });
    const { findByText, getByText, container } = mount({ film });
    const button = await findByText(t("motion_film"));
    await act(async () => void film.tools.mock.results[0].value);
    expect(button.closest("button")!.className).toContain("warn");
    fireEvent.click(button);
    expect(film.make).not.toHaveBeenCalled();
    const said = t("motion_film_needs_ffmpeg", { how: t("motion_film_how_mac") });
    expect(getByText(said)).toBeTruthy();
    expect(container.querySelector(".motion-note")!.textContent).toContain("brew install ffmpeg");
  });

  it("stops a film on Cancel, and says it was cancelled", async () => {
    const { film, end } = filmOf({ chrome: true, ffmpeg: true, os: "linux" });
    const { findByText, getByText } = mount({ film });
    await act(async () => void fireEvent.click(await findByText(t("motion_film"))));
    fireEvent.click(getByText(t("motion_film_cancel")));
    expect(film.cancel).toHaveBeenCalledTimes(1);
    await act(async () => end().reject("cancelled"));
    expect(getByText(t("motion_film_cancelled"))).toBeTruthy();
    expect(getByText(t("motion_film"))).toBeTruthy();
  });

  it("says what went wrong when a film fails", async () => {
    const { film, end } = filmOf({ chrome: true, ffmpeg: true, os: "linux" });
    const { findByText, getByText } = mount({ film });
    await act(async () => void fireEvent.click(await findByText(t("motion_film"))));
    await act(async () => end().reject("ffmpeg: Unknown encoder 'libx264'"));
    expect(getByText("ffmpeg: Unknown encoder 'libx264'")).toBeTruthy();
  });
});
