import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { boxFrom, pieceFrom, piecePath, type Box, type Piece } from "../lib/piece";
import type { CommentAnchor } from "../types";

export type ElementAnchor = Extract<CommentAnchor, { kind: "element" }>;
export type PieceMark = { id: string; n: number; anchor: ElementAnchor };

type Said = Record<string, unknown>;

/**
 * The layer over an html page's frame where a piece of the page is
 * picked: the button, the card, the heading. It sits in the frame's own
 * box, so its pixels are the page's. The page is in a sandbox the window
 * cannot look into, so the layer asks: "what is at this point?", "where
 * is this piece now?", and the frame's picker (PICK_RUNTIME) answers.
 *
 * What comes back is the page talking. Only this layer's own frame is
 * heard, and every answer goes through lib/piece before it is drawn or
 * handed up: nothing a page says moves anything but a rectangle.
 *
 * A click picks the piece under the pointer; a click inside what is
 * picked climbs to the piece around it. A comment's piece is drawn where
 * the frame finds it today, and where it was, dashed, when it is gone.
 */
export default function PieceLayer({
  frame,
  picking,
  marks,
  pending,
  onPick,
  onPickMark,
  tick = 0,
}: {
  frame: React.RefObject<HTMLIFrameElement>;
  /** The piece tool is in hand: the layer takes the pointer. */
  picking: boolean;
  /** The open comments on pieces of what is on screen (this slide, this artboard). */
  marks: PieceMark[];
  /** The piece picked and not yet commented on. */
  pending: ElementAnchor | null;
  /** A piece was picked: its box is on the page, not on the screen (the scroll is added). */
  onPick: (p: Piece) => void;
  onPickMark?: (m: PieceMark) => void;
  /** Bumped when what the frame shows changed without the frame saying so (another slide). */
  tick?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Piece | null>(null);
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  /** Where the frame found each piece: a box, null when it is gone, absent while it has not said. */
  const [found, setFound] = useState<Record<string, Box | null>>({});
  const [views, setViews] = useState(0);
  /** How large a page pixel is on screen: the names and numbers the layer
   *  writes keep their size however far the page is. */
  const [zoom, setZoom] = useState(1);
  const measure = () => {
    const el = ref.current;
    const r = el?.getBoundingClientRect();
    const z = el && r && r.width > 0 && el.offsetWidth > 0 ? r.width / el.offsetWidth : 1;
    setZoom((was) => (Math.abs(was - z) > 0.005 ? z : was));
  };
  const seq = useRef(0);
  const moves = useRef(0);
  /** The last pick, for a second click on the same piece to climb from:
   *  the piece under the pointer, how far up from it, the piece picked. */
  const last = useRef<{ leaf: Piece; up: number; picked: Piece } | null>(null);

  const ask = (kind: "pick" | "locate", body: Said) =>
    new Promise<Said | null>((resolve) => {
      const win = frame.current?.contentWindow;
      if (!win) return resolve(null);
      const id = `${kind}-${++seq.current}`;
      const done = (m: Said | null) => {
        window.removeEventListener("message", on);
        clearTimeout(timer);
        resolve(m);
      };
      const on = (e: MessageEvent) => {
        if (e.source !== win) return;
        const m = e.data as Said | null;
        if (m && typeof m === "object" && m.hark === kind && m.id === id) done(m);
      };
      window.addEventListener("message", on);
      const timer = setTimeout(() => done(null), 500);
      win.postMessage({ hark: kind, id, ...body }, "*");
    });

  // The frame says where it is scrolled to, when it loads and as it moves.
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as Said | null;
      if (!m || typeof m !== "object" || m.hark !== "view") return;
      const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0);
      setScroll({ x: n(m.sx), y: n(m.sy) });
      setViews((v) => v + 1);
    };
    window.addEventListener("message", on);
    frame.current?.contentWindow?.postMessage({ hark: "view" }, "*");
    return () => window.removeEventListener("message", on);
  }, [frame]);

  const wanted = pending ? [...marks, { id: "pending", n: 0, anchor: pending }] : marks;
  const key = wanted.map((m) => `${m.id}\n${m.anchor.path.join("\n")}\n${m.anchor.text ?? ""}`).join("\n\n");
  useEffect(() => {
    let live = true;
    measure();
    void Promise.all(
      wanted.map(async (m) => {
        const said = await ask("locate", { path: m.anchor.path, text: m.anchor.text ?? "" });
        return [m.id, said ? boxFrom(said.box) : undefined] as const;
      }),
    ).then((all) => {
      if (live) setFound(Object.fromEntries(all.filter(([, box]) => box !== undefined)) as Record<string, Box | null>);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, views, tick]);
  useEffect(() => {
    if (!pending) last.current = null;
  }, [pending]);
  useEffect(() => {
    if (!picking) setHover(null);
  }, [picking]);

  /** A pointer in the page's pixels: the layer may be scaled on screen. */
  const at = (e: { clientX: number; clientY: number }) => {
    const el = ref.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const sx = r.width > 0 && el.offsetWidth > 0 ? el.offsetWidth / r.width : 1;
    const sy = r.height > 0 && el.offsetHeight > 0 ? el.offsetHeight / r.height : 1;
    return { x: Math.max(0, (e.clientX - r.left) * sx), y: Math.max(0, (e.clientY - r.top) * sy) };
  };
  const same = (a: Piece, b: Piece) => a.path.join("\n") === b.path.join("\n") && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  const pick = async (e: { clientX: number; clientY: number }) => {
    const p = at(e);
    const said = await ask("pick", { ...p, up: 0 });
    const leaf = said ? pieceFrom(said.piece) : null;
    if (!leaf) {
      last.current = null;
      return;
    }
    const was = last.current;
    let picked = leaf;
    let up = 0;
    // The same piece clicked again: the one around what is picked.
    if (was && same(was.leaf, leaf)) {
      const above = await ask("pick", { ...p, up: was.up + 1 });
      const around = above ? pieceFrom(above.piece) : null;
      // Nothing further around (the frame says the same piece again):
      // back to the one under the pointer.
      if (around && !same(around, was.picked)) {
        picked = around;
        up = was.up + 1;
      }
    }
    last.current = { leaf, up, picked };
    onPick({ ...picked, x: picked.x + scroll.x, y: picked.y + scroll.y });
  };
  const place = (b: Box) => ({ left: b.x, top: b.y, width: b.w, height: b.h });
  /** Where a piece was, on the screen of today. */
  const was = (a: ElementAnchor): Box => ({ x: a.x - scroll.x, y: a.y - scroll.y, w: Math.max(1, a.w), h: Math.max(1, a.h) });

  return (
    <div
      ref={ref}
      className={`piece-layer ${picking ? "picking" : ""}`}
      onMouseMove={(e) => {
        if (!picking) return;
        measure();
        const n = ++moves.current;
        void ask("pick", { ...at(e), up: 0 }).then((said) => {
          if (n === moves.current) setHover(said ? pieceFrom(said.piece) : null);
        });
      }}
      onMouseLeave={() => {
        moves.current++;
        setHover(null);
      }}
      onMouseDown={(e) => picking && e.preventDefault()}
      onClick={(e) => picking && void pick(e)}
      // Over the page the wheel is the layer's: it is handed down, so a document still scrolls.
      onWheel={(e) => picking && frame.current?.contentWindow?.postMessage({ hark: "scroll", dx: e.deltaX, dy: e.deltaY }, "*")}
    >
      {marks.map((m) => {
        const box = found[m.id];
        if (box === undefined) return null;
        return (
          <button
            key={m.id}
            className={`piece-mark ${box ? "" : "orphan"}`}
            style={place(box ?? was(m.anchor))}
            title={box ? undefined : t("pc_orphan")}
            onClick={(e) => {
              e.stopPropagation();
              onPickMark?.(m);
            }}
          >
            <span className="piece-badge" style={{ transform: `scale(${1 / zoom})` }}>{m.n}</span>
          </button>
        );
      })}
      {pending && <div className="piece-sel" style={place(found.pending ?? was(pending))} />}
      {picking && hover && (
        <div className="piece-hover" style={place(hover)}>
          <span className={`piece-crumb ${hover.y * zoom < 22 ? "in" : ""}`} style={{ transform: `scale(${1 / zoom})` }}>{hover.path.length ? piecePath(hover.path.slice(-2)) : t("tool_piece")}</span>
        </div>
      )}
    </div>
  );
}
