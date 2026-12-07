import { describe, expect, it } from "vitest";
import { MAX_ZOOM, MIN_ZOOM, fitView, panBy, stepZoom, wheelView, zoomAt, zoomLabel, type View } from "./canvasView";

const room = { w: 1000, h: 600 };
const centred = (zoom: number): View => ({ zoom, x: 0, y: 0 });
/** Where a point of the sheet (measured from its centre) is on screen (from the room's centre). */
const onScreen = (v: View, sx: number, sy: number) => ({ x: v.x + sx * v.zoom, y: v.y + sy * v.zoom });

describe("fitView", () => {
  it("shows the whole sheet, centred, with air around it", () => {
    const v = fitView(room, { w: 2000, h: 1000 });
    expect(v.x).toBe(0);
    expect(v.y).toBe(0);
    expect(2000 * v.zoom).toBeLessThanOrEqual(room.w - 40);
    expect(1000 * v.zoom).toBeLessThanOrEqual(room.h - 40);
    expect(v.zoom).toBeGreaterThan(0.4);
  });

  it("never blows a small sheet up past its real size", () => {
    expect(fitView(room, { w: 300, h: 200 }).zoom).toBe(1);
  });

  it("a room not measured yet gives a zoom that is still a zoom", () => {
    const v = fitView({ w: 0, h: 0 }, { w: 1440, h: 900 });
    expect(v.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
    expect(Number.isFinite(v.zoom)).toBe(true);
  });
});

describe("zoomAt", () => {
  it("keeps what is under the pointer under the pointer", () => {
    const before = { zoom: 0.5, x: 30, y: -10 };
    const pointer = { x: 200, y: 120 };
    // The sheet point under the pointer, before.
    const sx = (pointer.x - before.x) / before.zoom;
    const sy = (pointer.y - before.y) / before.zoom;
    const after = zoomAt(before, 1.5, pointer);
    expect(after.zoom).toBeCloseTo(0.75);
    expect(onScreen(after, sx, sy).x).toBeCloseTo(pointer.x);
    expect(onScreen(after, sx, sy).y).toBeCloseTo(pointer.y);
  });

  it("at the centre of the room, zooms without moving a centred sheet", () => {
    const after = zoomAt(centred(1), 2, { x: 0, y: 0 });
    expect(after).toEqual({ zoom: 2, x: 0, y: 0 });
  });

  it("stops at the nearest and the farthest zoom, and does not drift there", () => {
    const far = zoomAt(centred(MAX_ZOOM), 3, { x: 100, y: 100 });
    expect(far.zoom).toBe(MAX_ZOOM);
    expect(far.x).toBe(0);
    const near = zoomAt(centred(MIN_ZOOM), 0.1, { x: 100, y: 100 });
    expect(near.zoom).toBe(MIN_ZOOM);
    expect(near.x).toBe(0);
  });
});

describe("panBy", () => {
  it("moves the sheet by what the hand moved", () => {
    expect(panBy({ zoom: 0.5, x: 10, y: 20 }, 15, -5)).toEqual({ zoom: 0.5, x: 25, y: 15 });
  });
});

describe("wheelView", () => {
  it("a plain scroll moves the sheet the other way, as a page scrolls", () => {
    const v = wheelView(centred(1), { dx: 10, dy: 40, zoom: false }, { x: 0, y: 0 });
    expect(v).toEqual({ zoom: 1, x: -10, y: -40 });
  });

  it("a pinch or a held modifier zooms at the pointer: up is closer", () => {
    const closer = wheelView(centred(1), { dx: 0, dy: -100, zoom: true }, { x: 50, y: 50 });
    expect(closer.zoom).toBeGreaterThan(1);
    const farther = wheelView(centred(1), { dx: 0, dy: 100, zoom: true }, { x: 50, y: 50 });
    expect(farther.zoom).toBeLessThan(1);
  });

  it("a small pinch is a small zoom: the trackpad sends many of them", () => {
    const v = wheelView(centred(1), { dx: 0, dy: -2, zoom: true }, { x: 0, y: 0 });
    expect(v.zoom).toBeGreaterThan(1);
    expect(v.zoom).toBeLessThan(1.05);
  });
});

describe("stepZoom", () => {
  it("goes to the next round stop, in or out", () => {
    expect(stepZoom(centred(0.62), 1).zoom).toBe(0.75);
    expect(stepZoom(centred(0.62), -1).zoom).toBe(0.5);
    expect(stepZoom(centred(1), 1).zoom).toBe(1.5);
  });

  it("stays at the ends", () => {
    expect(stepZoom(centred(MAX_ZOOM), 1).zoom).toBe(MAX_ZOOM);
    expect(stepZoom(centred(MIN_ZOOM), -1).zoom).toBe(MIN_ZOOM);
  });
});

describe("zoomLabel", () => {
  it("is a whole percent", () => {
    expect(zoomLabel(0.624)).toBe("62%");
    expect(zoomLabel(1)).toBe("100%");
    expect(zoomLabel(0.04)).toBe("4%");
  });
});
