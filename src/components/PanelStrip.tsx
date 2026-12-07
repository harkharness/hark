import { useEffect, useRef, useState } from "react";
import { Compass, FileText, FolderTree, PanelRight, Plus, SquareKanban, SquareTerminal, X } from "lucide-react";
import { KIND_ICON } from "./kindIcon";
import { t } from "../lib/i18n";
import type { PanelTab } from "../lib/panelTabs";
import type { ArtifactKind } from "../types";

/** A tab as the strip draws it: what it is, and what to call it. */
export type StripTab = {
  id: string;
  kind: PanelTab["kind"];
  title: string;
  /** A page's own kind (document, deck, sheet…), for its icon. */
  pageKind?: ArtifactKind;
  /** Unsaved work under this tab. */
  dirty?: boolean;
};

/** Something the panel can open: a row of the launcher and of the "+". */
export type LaunchItem = {
  id: string;
  label: string;
  shortcut?: string;
  /** What already runs or is open ("2 open"), said beside the name. */
  state?: string;
};

const ITEM_ICON: Record<string, typeof Plus> = { terminal: SquareTerminal, files: FolderTree, browser: Compass, board: SquareKanban };

function TabIcon({ tab }: { tab: StripTab }) {
  // A page being made wears the icon of the page it will be.
  if (tab.kind === "page" || tab.kind === "making") {
    const Icon = (tab.pageKind && KIND_ICON[tab.pageKind]) || FileText;
    return <Icon size={12} className={`art-kind ${tab.pageKind ?? ""} ${tab.kind === "making" ? "making-icon" : ""}`} />;
  }
  const Icon = ITEM_ICON[tab.kind] ?? FileText;
  return <Icon size={12} />;
}

function Rows({ items, role, onLaunch }: { items: LaunchItem[]; role?: "menuitem"; onLaunch: (id: string) => void }) {
  return (
    <>
      {items.map((item) => {
        const Icon = ITEM_ICON[item.id] ?? Plus;
        return (
          <button key={item.id} role={role} className="panel-launch-row" onClick={() => onLaunch(item.id)}>
            <Icon size={13} />
            <span className="panel-launch-name">{item.label}</span>
            {item.state && <span className="panel-launch-state">{item.state}</span>}
            {item.shortcut && <span className="panel-launch-key">{item.shortcut}</span>}
          </button>
        );
      })}
    </>
  );
}

/**
 * The empty panel: nothing open is not a blank wall, it is the list of
 * what can open beside the conversation, with the shortcut of each and a
 * word on what already runs.
 */
export function PanelLauncher({ items, onLaunch }: { items: LaunchItem[]; onLaunch: (id: string) => void }) {
  return (
    <div className="panel-launcher">
      <div className="panel-launch-list">
        <div className="panel-launch-hint">{t("panel_launch_hint")}</div>
        <Rows items={items} onLaunch={onLaunch} />
      </div>
    </div>
  );
}

/**
 * The strip of tabs of the side panel (lib/panelTabs): one tab per thing
 * open beside the chat, a "+" that is the launcher as a menu, and the one
 * button that hides the panel. It replaced a frame per panel, each with
 * its own title bar, collapse, expand and close.
 */
export default function PanelStrip({
  tabs,
  active,
  items,
  onActivate,
  onClose,
  onLaunch,
  onHide,
  onMove,
  actions,
}: {
  tabs: StripTab[];
  active: string | null;
  items: LaunchItem[];
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onLaunch: (id: string) => void;
  onHide: () => void;
  /** A tab dragged onto the place of another. */
  onMove?: (id: string, to: number) => void;
  /** Controls of the tab on screen (a terminal's "resume", say). */
  actions?: React.ReactNode;
}) {
  /** Where the "+" menu hangs, in the window: the strip scrolls its tabs
   *  sideways, and a menu inside it would be cut with them. */
  const [menuAt, setMenuAt] = useState<{ top: number; left: number } | null>(null);
  const menu = menuAt !== null;
  const setMenu = (open: boolean, from?: HTMLElement) => {
    if (!open) return setMenuAt(null);
    const r = from?.getBoundingClientRect();
    setMenuAt({ top: (r?.bottom ?? 0) + 6, left: Math.max(8, Math.min(r?.left ?? 0, window.innerWidth - 262)) });
  };
  const menuRef = useRef<HTMLSpanElement>(null);
  const dragged = useRef<string | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    const onPress = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPress);
    };
  }, [menu]);

  return (
    <div className="panel-strip" data-tauri-drag-region>
      <div className="panel-tabs" role="tablist">
        {tabs.map((tab, index) => (
          <span key={tab.id} className={`panel-tab ${tab.id === active ? "on" : ""}`}>
            <button
              role="tab"
              aria-selected={tab.id === active}
              className="panel-tab-name"
              title={tab.title}
              draggable={!!onMove}
              onClick={() => onActivate(tab.id)}
              // The middle button closes, as every tabbed thing does.
              onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
              onDragStart={(e) => {
                dragged.current = tab.id;
                e.dataTransfer.setData("text/plain", tab.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => onMove && dragged.current && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = dragged.current ?? e.dataTransfer.getData("text/plain");
                dragged.current = null;
                if (id && id !== tab.id) onMove?.(id, index);
              }}
            >
              <TabIcon tab={tab} />
              <span className="panel-tab-title">{tab.title}</span>
              {tab.dirty && <i className="panel-tab-dirty" title={t("panel_unsaved")} aria-hidden="true" />}
            </button>
            <button className="panel-tab-close" title={t("panel_tab_close", { name: tab.title })} onClick={() => onClose(tab.id)}>
              <X size={11} />
            </button>
          </span>
        ))}
        <span className="panel-plus" ref={menuRef}>
          <button className="frame-ctl" title={t("panel_new_tab")} aria-haspopup="menu" aria-expanded={menu} onClick={(e) => setMenu(!menu, e.currentTarget)}>
            <Plus size={13} />
          </button>
          {menu && (
            <div className="panel-menu" role="menu" style={menuAt ?? undefined}>
              <Rows
                items={items}
                role="menuitem"
                onLaunch={(id) => {
                  setMenu(false);
                  onLaunch(id);
                }}
              />
            </div>
          )}
        </span>
      </div>
      <span className="panel-strip-actions">
        {actions}
        <button className="frame-ctl on" title={t("panel_hide")} onClick={onHide}>
          <PanelRight size={13} />
        </button>
      </span>
    </div>
  );
}
