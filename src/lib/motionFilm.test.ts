import { describe, expect, it } from "vitest";
import { FILM_CANCELLED, filmNeeds, filmPercent, filmProgress } from "./motionFilm";
import { t } from "./i18n";

describe("what a film of a motion needs from the machine", () => {
  it("needs nothing said when the browser and the encoder are both there", () => {
    expect(filmNeeds({ chrome: true, ffmpeg: true, os: "macos" })).toBeNull();
  });

  it("names ffmpeg when it is the one missing, and how to get it on this system", () => {
    const mac = filmNeeds({ chrome: true, ffmpeg: false, os: "macos" })!;
    expect(mac).toBe(t("motion_film_needs_ffmpeg", { how: t("motion_film_how_mac") }));
    expect(mac).toContain("brew install ffmpeg");
    const linux = filmNeeds({ chrome: true, ffmpeg: false, os: "linux" })!;
    expect(linux).toContain("apt install ffmpeg");
    expect(filmNeeds({ chrome: true, ffmpeg: false, os: "windows" })).toBe(t("motion_film_needs_ffmpeg", { how: t("motion_film_how_other") }));
  });

  it("names the browser when it is the one missing, and both when both are", () => {
    const browser = filmNeeds({ chrome: false, ffmpeg: true, os: "linux" })!;
    expect(browser).toBe(t("motion_film_needs_chrome"));
    for (const name of ["Chrome", "Chromium", "Edge"]) expect(browser).toContain(name);
    const both = filmNeeds({ chrome: false, ffmpeg: false, os: "macos" })!;
    expect(both).toContain("Chrome");
    expect(both).toContain("ffmpeg");
    expect(both).toContain("brew install ffmpeg");
  });

  it("takes anything that is not a plain yes for a tool as missing", () => {
    expect(filmNeeds({ chrome: "yes", ffmpeg: 1 } as unknown as Parameters<typeof filmNeeds>[0])).toContain("ffmpeg");
    expect(filmNeeds(null)).not.toBeNull();
  });
});

describe("how far a film is", () => {
  it("is a whole percent, held between nothing and all", () => {
    expect(filmPercent(0, 96)).toBe(0);
    expect(filmPercent(48, 96)).toBe(50);
    expect(filmPercent(95, 96)).toBe(98);
    expect(filmPercent(96, 96)).toBe(100);
    expect(filmPercent(200, 96)).toBe(100);
    expect(filmPercent(5, 0)).toBe(0);
    expect(filmPercent(Number.NaN, 96)).toBe(0);
  });

  it("reads a progress event as numbers, and only this page's", () => {
    expect(filmProgress({ id: "launch", done: 12, of: 96 }, "launch")).toEqual({ done: 12, of: 96 });
    expect(filmProgress({ id: "other", done: 12, of: 96 }, "launch")).toBeNull();
    expect(filmProgress({ id: "launch", done: "12", of: 96 }, "launch")).toBeNull();
    expect(filmProgress({ id: "launch", done: 12 }, "launch")).toBeNull();
    expect(filmProgress("12 of 96", "launch")).toBeNull();
    expect(filmProgress(null, "launch")).toBeNull();
  });

  it("knows the answer of a film that was stopped", () => {
    expect(FILM_CANCELLED).toBe("cancelled");
  });
});
