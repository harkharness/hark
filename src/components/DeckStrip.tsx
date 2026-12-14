import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { t } from "../lib/i18n";

/** What a person can do to a deck's slides by hand (lib/deckEdit does it on the file). */
export type DeckEdit = {
  add: (after: number) => void;
  duplicate: (n: number) => void;
  remove: (n: number) => void;
  move: (from: number, to: number) => void;
};

/**
 * The deck's thumbnails: one per slide, the one on screen lit, a click
 * goes to it. When the deck can be changed by hand each thumbnail has a
 * menu (new slide after it, duplicate, move earlier or later, remove),
 * opened by its button or a right click, a thumbnail is dragged to
 * another place with a line showing where it lands, and a plus at the
 * end adds a slide after the one on screen.
 */
export default function DeckStrip({
  title,
  doc,
  count,
  at,
  onGo,
  edit = null,
}: {
  title: string;
  /** The document every thumbnail loads; each is told its own slide. */
  doc: string;
  count: number;
  at: number;
  onGo: (n: number) => void;
  edit?: DeckEdit | null;
}) {
  /** A slide's menu, hung in the window: the strip scrolls sideways and would cut it. */
  const [menu, setMenu] = useState<{ n: number; top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dragged = useRef<number | null>(null);
  const [drop, setDrop] = useState<{ over: number; after: boolean } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    const onPress = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPress);
    };
  }, [menu]);
  // The slides changed under an open menu: its number may name another slide now.
  useEffect(() => setMenu(null), [doc, count]);

  const openAt = (n: number, top: number, left: number) => setMenu({ n, top, left: Math.max(8, Math.min(left, window.innerWidth - 212)) });
  const act = (run: () => void) => {
    setMenu(null);
    run();
  };
  /** Which side of the thumbnail the pointer is on: the slide lands before or after it. */
  const sideOf = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX > r.left + r.width / 2;
  };

  return (
    <>
      <div className="art-strip" role="list">
        {Array.from({ length: count }, (_, i) => (
          <div
            key={i}
            role="listitem"
            className={`art-strip-slide ${i === at ? "on" : ""} ${drop?.over === i ? (drop.after ? "drop-after" : "drop-before") : ""}`}
            draggable={!!edit}
            title={edit ? t("deck_drag_hint") : undefined}
            onDragStart={(e) => {
              if (!edit) return;
              dragged.current = i;
              e.dataTransfer.setData("text/hark-slide", String(i));
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (!edit || dragged.current == null) return;
              e.preventDefault();
              const after = sideOf(e);
              if (drop?.over !== i || drop.after !== after) setDrop({ over: i, after });
            }}
            onDragLeave={() => drop?.over === i && setDrop(null)}
            onDragEnd={() => {
              dragged.current = null;
              setDrop(null);
            }}
            onDrop={(e) => {
              const from = dragged.current;
              dragged.current = null;
              setDrop(null);
              if (!edit || from == null) return;
              e.preventDefault();
              // The place between two thumbnails, counted without the one being moved.
              const gap = sideOf(e) ? i + 1 : i;
              const to = gap > from ? gap - 1 : gap;
              if (to !== from) edit.move(from, to);
            }}
            onContextMenu={(e) => {
              if (!edit) return;
              e.preventDefault();
              openAt(i, e.clientY + 4, e.clientX);
            }}
          >
            <button className="art-strip-go" onClick={() => onGo(i)} title={t("deck_go", { n: i + 1 })} aria-current={i === at ? "true" : undefined}>
              <iframe
                className="art-strip-frame"
                title={`${title} ${i + 1}`}
                sandbox="allow-scripts"
                srcDoc={doc}
                tabIndex={-1}
                onLoad={(e) => e.currentTarget.contentWindow?.postMessage({ hark: "slide", n: i }, "*")}
              />
              <span>{i + 1}</span>
            </button>
            {edit && (
              <button
                className="art-strip-more"
                aria-label={t("deck_slide_menu", { n: i + 1 })}
                aria-haspopup="menu"
                aria-expanded={menu?.n === i}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  if (menu?.n === i) setMenu(null);
                  else openAt(i, r.bottom + 4, r.left);
                }}
              >
                <MoreHorizontal size={12} />
              </button>
            )}
          </div>
        ))}
        {edit && (
          <button className="art-strip-add" aria-label={t("deck_slide_add_here")} title={t("deck_slide_add_here")} onClick={() => edit.add(at)}>
            <Plus size={16} />
          </button>
        )}
      </div>
      {menu && edit && (
        // Above the present view, and upward when the strip is at the bottom of the window.
        <div className="panel-menu tab-menu deck-menu" role="menu" ref={menuRef} style={{ top: Math.max(8, Math.min(menu.top, window.innerHeight - 190)), left: menu.left }}>
          <button role="menuitem" autoFocus className="panel-launch-row" onClick={() => act(() => edit.add(menu.n))}>
            <Plus size={13} />
            <span className="panel-launch-name">{t("deck_slide_add")}</span>
          </button>
          <button role="menuitem" className="panel-launch-row" onClick={() => act(() => edit.duplicate(menu.n))}>
            <Copy size={13} />
            <span className="panel-launch-name">{t("deck_slide_duplicate")}</span>
          </button>
          <button role="menuitem" className="panel-launch-row" disabled={menu.n <= 0} onClick={() => act(() => edit.move(menu.n, menu.n - 1))}>
            <ArrowLeft size={13} />
            <span className="panel-launch-name">{t("deck_slide_earlier")}</span>
          </button>
          <button role="menuitem" className="panel-launch-row" disabled={menu.n >= count - 1} onClick={() => act(() => edit.move(menu.n, menu.n + 1))}>
            <ArrowRight size={13} />
            <span className="panel-launch-name">{t("deck_slide_later")}</span>
          </button>
          <button role="menuitem" className="panel-launch-row" disabled={count < 2} onClick={() => act(() => edit.remove(menu.n))}>
            <Trash2 size={13} />
            <span className="panel-launch-name">{t("deck_slide_remove")}</span>
          </button>
        </div>
      )}
    </>
  );
}
