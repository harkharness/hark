import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, Minus, Plus } from "lucide-react";
import { artboardDocument, artboards, layoutArtboards } from "../lib/artboards";
import { canvasSize } from "../lib/artifactView";
import { fitView, panBy, stepZoom, wheelView, zoomLabel, type View } from "../lib/canvasView";
import { t } from "../lib/i18n";

/** What the pointer does on a canvas: the page's own clicks, moving the
 *  canvas, or one of the marks drawn over it. */
export type CanvasTool = "select" | "hand" | "piece" | "pen" | "rect" | "text";

/**
 * Hark's canvas for a design, walked like a map: a drag moves it, a
 * scroll moves it, a pinch (or ⌘ + scroll) zooms at the pointer, from a
 * whole board down to a pixel. A design that marks its sections as
 * artboards (lib/artboards) shows them all at once, each sheet under its
 * name; one click opens an artboard alone, where it is edited and marked.
 *
 * It replaced a single sheet under a row of seven zoom pills. The page is
 * only the artwork: every control here is Hark's.
 */
export default function CanvasView({
  title,
  html,
  scripts,
  tool,
  frameRef,
  overlay,
  onBoard,
  prepare = (doc) => doc,
}: {
  title: string;
  /** The design as written. */
  html: string;
  scripts: boolean;
  tool: CanvasTool;
  /** The frame of the sheet being worked on (marks ask it what is under them). */
  frameRef?: React.RefObject<HTMLIFrameElement>;
  /** Drawn over the sheet being worked on, in its own pixels (the marks). */
  overlay?: (size: { w: number; h: number }) => ReactNode;
  /** Which artboard is open alone (null: all at once, or a design with none). */
  onBoard?: (index: number | null, name: string | null) => void;
  /** What a sheet's document gets before it loads (Hark's own style and runtime). */
  prepare?: (doc: string) => string;
}) {
  const boards = useMemo(() => artboards(html), [html]);
  /** The artboard open alone; null is all of them at once. */
  const [at, setAt] = useState<number | null>(null);
  const alone = boards.length > 0 && at != null && at < boards.length ? at : null;
  const all = boards.length > 0 && alone == null;

  // What is on the board: every artboard, one of them, or the one sheet a
  // design with no artboards is.
  const sheets = useMemo(() => {
    if (boards.length === 0) {
      const size = canvasSize(html);
      return { items: [{ name: null as string | null, index: 0, x: 0, y: 0, ...size, doc: html }], w: size.w, h: size.h };
    }
    if (alone != null) {
      const b = boards[alone];
      return { items: [{ name: b.name, index: alone, x: 0, y: 0, w: b.w, h: b.h, doc: artboardDocument(html, alone) }], w: b.w, h: b.h };
    }
    const laid = layoutArtboards(boards);
    return { items: boards.map((b, i) => ({ name: b.name, index: i, ...laid.boxes[i], doc: artboardDocument(html, i) })), w: laid.w, h: laid.h };
  }, [html, boards, alone]);

  const boardRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** Null follows the room: the whole board on screen, whatever its size. */
  const [own, setOwn] = useState<View | null>(null);
  const view = own ?? fitView(room, sheets);
  const viewRef = useRef(view);
  viewRef.current = view;
  // Another board (one artboard, all of them) starts shown whole.
  useEffect(() => setOwn(null), [alone, boards.length]);
  // A piece is picked on one sheet: with every artboard on screen, the
  // tool opens the first.
  useEffect(() => {
    if (tool === "piece" && all) setAt(0);
  }, [tool, all]);
  useEffect(() => {
    onBoard?.(alone, alone != null ? boards[alone].name : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alone]);

  /** A pointer, measured from the middle of the room. */
  const fromCentre = (clientX: number, clientY: number) => {
    const r = boardRef.current?.getBoundingClientRect();
    return r ? { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 } : { x: 0, y: 0 };
  };

  // The wheel: a scroll walks, a pinch zooms. Listened to natively, since
  // the browser must be told not to scroll or zoom the window instead.
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setOwn(wheelView(viewRef.current, { dx: e.deltaX, dy: e.deltaY, zoom: e.ctrlKey || e.metaKey }, fromCentre(e.clientX, e.clientY)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  // A frame that runs Hark's runtime hands its own wheel up: over the
  // page the event never reaches this window otherwise.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { hark?: string; dx?: number; dy?: number; zoom?: boolean; x?: number; y?: number } | null;
      if (m?.hark !== "wheel" || typeof m.dx !== "number" || typeof m.dy !== "number") return;
      const frame = [...(boardRef.current?.querySelectorAll("iframe") ?? [])].find((f) => f.contentWindow === e.source);
      if (!frame) return;
      const r = frame.getBoundingClientRect();
      const z = viewRef.current.zoom;
      setOwn(wheelView(viewRef.current, { dx: m.dx, dy: m.dy, zoom: !!m.zoom }, fromCentre(r.left + (m.x ?? 0) * z, r.top + (m.y ?? 0) * z)));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Space held is the hand, for as long as it is held.
  const [space, setSpace] = useState(false);
  useEffect(() => {
    const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") || (document.activeElement as HTMLElement | null)?.isContentEditable;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || typing()) return;
      e.preventDefault();
      setSpace(true);
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpace(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /** A drag that moves the canvas, followed on the window so it does not
   *  stop where the pointer leaves the board. */
  const startPan = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest?.(".mark-layer.drawing, .piece-layer.picking, .piece-mark, .canvas-chrome")) return;
    e.preventDefault();
    let last = { x: e.clientX, y: e.clientY };
    const move = (ev: MouseEvent) => {
      setOwn(panBy(viewRef.current, ev.clientX - last.x, ev.clientY - last.y));
      last = { x: ev.clientX, y: ev.clientY };
    };
    const end = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", end);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", end);
  };

  // A sheet is a handle to drag by when nothing in it would answer the
  // pointer anyway (scripts off), when the hand is picked or held, and
  // always while every artboard is on screen: that view is for looking.
  const shield = all || !scripts || tool === "hand" || space;

  return (
    <div className="canvas-view">
      <div className={`canvas-board ${shield ? "grab" : ""}`} ref={boardRef} onMouseDown={startPan} title={t("canvas_hint")}>
        <div
          className="canvas-world"
          style={{ width: sheets.w, height: sheets.h, transform: `translate(calc(-50% + ${Math.round(view.x)}px), calc(-50% + ${Math.round(view.y)}px)) scale(${view.zoom})` }}
        >
          {sheets.items.map((s) => (
            <div key={`${alone ?? "all"}-${s.index}`} className="canvas-art" style={{ left: s.x, top: s.y, width: s.w, height: s.h }}>
              {all && (
                // The name keeps its size on screen however far the board is.
                <button className="canvas-label canvas-chrome" style={{ transform: `scale(${1 / view.zoom})` }} onClick={() => setAt(s.index)} title={t("canvas_one")}>
                  {s.name}
                  {/* Laid out and not made yet (the recipes' skeleton). */}
                  {boards[s.index]?.todo && <span className="canvas-todo">{t("canvas_todo")}</span>}
                </button>
              )}
              <div className="canvas-sheet" style={{ width: s.w, height: s.h }}>
                <iframe
                  ref={all ? undefined : frameRef}
                  className="canvas-frame"
                  title={s.name ? `${title} · ${s.name}` : title}
                  sandbox={scripts ? "allow-scripts" : ""}
                  srcDoc={prepare(s.doc)}
                  style={{ width: s.w, height: s.h }}
                  tabIndex={all ? -1 : undefined}
                />
                {shield && <div className="canvas-shield" onDoubleClick={() => all && setAt(s.index)} />}
                {!all && overlay?.({ w: s.w, h: s.h })}
              </div>
            </div>
          ))}
        </div>

        {boards.length > 0 && (
          <div className="canvas-nav canvas-chrome">
            {alone == null ? (
              <span className="canvas-nav-text">{t("canvas_boards_n", { n: boards.length })}</span>
            ) : (
              <>
                <button className="frame-ctl" title={t("canvas_all")} onClick={() => setAt(null)}>
                  <LayoutGrid size={13} />
                </button>
                <button className="frame-ctl" title={t("canvas_prev")} disabled={alone <= 0} onClick={() => setAt(alone - 1)}>
                  <ChevronLeft size={13} />
                </button>
                <span className="canvas-nav-text">
                  <b>{boards[alone].name}</b> · {t("canvas_of", { n: alone + 1, total: boards.length })}
                </span>
                <button className="frame-ctl" title={t("canvas_next")} disabled={alone >= boards.length - 1} onClick={() => setAt(alone + 1)}>
                  <ChevronRight size={13} />
                </button>
              </>
            )}
          </div>
        )}

        <div className="canvas-zoom canvas-chrome">
          <button className="frame-ctl" title={t("canvas_farther")} onClick={() => setOwn(stepZoom(view, -1))}>
            <Minus size={12} />
          </button>
          <button className="canvas-zoom-value" title={t("canvas_fit_all")} onClick={() => setOwn(null)}>
            {zoomLabel(view.zoom)}
          </button>
          <button className="frame-ctl" title={t("canvas_closer")} onClick={() => setOwn(stepZoom(view, 1))}>
            <Plus size={12} />
          </button>
          <button className="canvas-zoom-real" title={t("canvas_real")} onClick={() => setOwn({ zoom: 1, x: 0, y: 0 })}>
            1:1
          </button>
        </div>
      </div>
    </div>
  );
}
