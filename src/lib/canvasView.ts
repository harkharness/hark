/**
 * Where a canvas is looked at from: how close, and how far the sheet was
 * moved from the middle of the room. A design, and later a board, is
 * walked the way a map is: a drag moves it, a scroll moves it, a pinch
 * zooms at the pointer. The viewer used to offer seven fixed zooms on a
 * row of pills, and nothing else. Pure: the gestures, as arithmetic.
 *
 * Points are measured from the room's centre, in screen pixels; the sheet
 * is drawn centred there, moved by `x, y`, scaled by `zoom`.
 */
export type View = { zoom: number; x: number; y: number };

/** From a whole board of artboards down to a pixel. */
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;

/** The stops the + and − walk through. */
const STOPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
/** Air kept around a sheet that is shown whole, on each side. */
const AIR = 24;
/** How much one wheel unit zooms: a trackpad pinch sends many small ones. */
const WHEEL_ZOOM = 0.0025;

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** The whole sheet on screen, centred; never past its real size. */
export function fitView(room: { w: number; h: number }, size: { w: number; h: number }): View {
  const z = Math.min((room.w - 2 * AIR) / size.w, (room.h - 2 * AIR) / size.h, 1);
  return { zoom: Number.isFinite(z) ? clamp(z) : MIN_ZOOM, x: 0, y: 0 };
}

/** Zoom by `factor` keeping the sheet point under `at` where it is. */
export function zoomAt(v: View, factor: number, at: { x: number; y: number }): View {
  const zoom = clamp(v.zoom * factor);
  // At either end nothing moves: zooming on would slide the sheet away.
  if (zoom === v.zoom) return v;
  const ratio = zoom / v.zoom;
  return { zoom, x: at.x - (at.x - v.x) * ratio, y: at.y - (at.y - v.y) * ratio };
}

export function panBy(v: View, dx: number, dy: number): View {
  return { zoom: v.zoom, x: v.x + dx, y: v.y + dy };
}

/** A wheel or a trackpad: a scroll moves the sheet as a page scrolls, a
 *  pinch (or a held modifier) zooms at the pointer. */
export function wheelView(v: View, wheel: { dx: number; dy: number; zoom: boolean }, at: { x: number; y: number }): View {
  return wheel.zoom ? zoomAt(v, Math.exp(-wheel.dy * WHEEL_ZOOM), at) : panBy(v, -wheel.dx, -wheel.dy);
}

/** The next round zoom, closer or farther, about the middle of the room. */
export function stepZoom(v: View, dir: 1 | -1): View {
  const next = dir === 1 ? STOPS.find((s) => s > v.zoom + 1e-9) : [...STOPS].reverse().find((s) => s < v.zoom - 1e-9);
  if (next == null) return v;
  const ratio = next / v.zoom;
  return { zoom: next, x: v.x * ratio, y: v.y * ratio };
}

export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
