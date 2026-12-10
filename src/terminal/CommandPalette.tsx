"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { searchSymbols, type SymbolInfo } from "@/client/marketData";
import { setAsOf, useTimeMachine } from "@/client/timeMachine";
import { useScreenerFeed } from "@/client/screenerFeed";
import { FAVORITE_INTERVALS, INTERVAL_META } from "@/core/market/intervals";
import { DOCK_VIEWS, PANELS, openDockView } from "./Dock";
import { Icons, ToolIcon } from "./icons";
import { DRAWING_LABELS } from "@/chart/drawings";
import type { DrawingType } from "@/chart/types";
import { INDICATOR_LIST } from "@/core/indicators/indicators";
import { stepIdea } from "./ideaActions";
import { Glyph, cx } from "./kit";
import { openReplayPicker } from "./ReplayPill";
import { DOCK_TABS, filterCommands, type Command } from "./shellModel";
import {
  LAYOUTS,
  addIndicator,
  getState,
  openSidePanel,
  setLayout,
  setTool,
  showMarketTab,
  toggleLinkSymbols,
  toggleMagnet,
  updateActiveCell,
  updateCell,
  updateScreener,
  useTerminal,
  type MarketTab,
  type SidePanel,
} from "./store";
import { Modal, useTerminalUI } from "./ui";
import { setTheme, toggleSyncCrosshair, usePrefs } from "./uiPrefs";
import "./shell.css";

// The command palette (#146): ⌘K / Ctrl+K from anywhere in the terminal. One
// box finds a symbol, any dock sub-view ("Scan › Day high/low"; the old tab
// names still find theirs), a side panel or a Market sub-tab, or an action (new
// alert, replay a day, toggle theme…), so controls used now and then can leave
// the screen (#159).
// ↑ ↓ move, Enter runs, Esc closes. A combobox over a listbox, for screen readers.

interface PaletteCommand extends Command {
  run: () => void;
  icon?: React.ReactNode;
}

/** The Market panel's sub-tabs, each its own entry so "sectors" opens Sectors directly. */
const MARKET_ENTRIES: Array<{ tab: MarketTab; label: string; keywords: string; icon: keyof typeof Icons }> = [
  { tab: "movers", label: "Market movers", keywords: "gainers losers volume 52-week", icon: "trending" },
  { tab: "sectors", label: "Sectors", keywords: "breadth rotation market", icon: "sectors" },
  { tab: "results", label: "Results calendar", keywords: "earnings market", icon: "calendar" },
];

/** Drawing tools reachable from ⌘K (#164): the ones the toolbar keeps inside a flyout. */
const PALETTE_TOOLS: DrawingType[] = ["channel", "hray", "pricerange", "daterange", "callout", "avwap"];

/** Show a side panel (never closes it, unlike the widget bar's toggle). */
function showPanel(panel: SidePanel) {
  const { watchlistOpen, sidePanel } = getState();
  if (!(watchlistOpen && sidePanel === panel)) openSidePanel(panel);
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const ui = useTerminalUI();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const replaying = useTimeMachine((state) => state.asOf !== null);
  const ideas = useScreenerFeed((feed) => feed.ideas.size);
  const panelOpen = useTerminal((state) => state.screener.open);
  const maximized = useTerminal((state) => state.screener.maximized);
  const interval = useTerminal((state) => state.cells[state.activeCell].interval);
  const layout = useTerminal((state) => state.layout);
  const compare = useTerminal((state) => state.cells[state.activeCell].compare ?? null);
  const linkSymbols = useTerminal((state) => state.linkSymbols);
  const magnet = useTerminal((state) => state.magnet);
  const syncCrosshair = usePrefs((prefs) => prefs.syncCrosshair);

  // Symbols as you type (the same search as the symbol dialog).
  useEffect(() => {
    const text = query.trim();
    if (!text) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchSymbols(text, controller.signal)
        .then((items) => setSymbols(items.slice(0, 6)))
        .catch(() => {});
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const tabs: PaletteCommand[] = DOCK_TABS.flatMap((tab) =>
      tab.views.map((view): PaletteCommand => {
        const meta = DOCK_VIEWS[view];
        const Icon = Icons[meta.icon] as (props: { size?: number }) => React.ReactElement;
        return { id: `tab-${view}`, group: "Tabs", label: `${tab.label} › ${meta.label}`, keywords: meta.keywords, icon: <Icon size={15} />, run: () => openDockView(view) };
      }),
    );
    const panels: PaletteCommand[] = [
      ...PANELS.map((panel): PaletteCommand => {
        const Icon = Icons[panel.icon] as (props: { size?: number }) => React.ReactElement;
        return { id: `panel-${panel.id}`, group: "Panels", label: panel.label, keywords: panel.keywords, icon: <Icon size={15} />, run: () => showPanel(panel.id) };
      }),
      ...MARKET_ENTRIES.map((entry): PaletteCommand => {
        const Icon = Icons[entry.icon] as (props: { size?: number }) => React.ReactElement;
        return { id: `market-${entry.tab}`, group: "Panels", label: entry.label, keywords: entry.keywords, icon: <Icon size={15} />, run: () => showMarketTab(entry.tab) };
      }),
    ];
    const resolvedDark = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
    const actions: PaletteCommand[] = [
      { id: "symbol", group: "Actions", label: "Change symbol", keywords: "search ticker stock", hint: "A–Z", icon: <Icons.search size={15} />, run: () => ui.openSearch() },
      { id: "add", group: "Actions", label: "Add to watchlist", keywords: "symbol list", icon: <Icons.plus size={15} />, run: () => ui.openSearch({ mode: "watchlist" }) },
      { id: "alert", group: "Actions", label: "New alert", keywords: "price level notify", icon: <Icons.bell size={15} />, run: () => showPanel("alerts") },
      { id: "indicators", group: "Actions", label: "Indicators", keywords: "ema rsi study", hint: "/", icon: <Icons.indicators size={15} />, run: () => ui.openIndicators() },
      replaying
        ? { id: "live", group: "Actions", label: "Back to live", keywords: "time machine replay", icon: <Glyph.live size={15} />, run: () => setAsOf(null) }
        : { id: "replay", group: "Actions", label: "Replay a day", keywords: "time machine past history", icon: <Glyph.replay size={15} />, run: () => openReplayPicker() },
      ...(replaying ? [{ id: "replay-day", group: "Actions" as const, label: "Replay another day", keywords: "time machine", icon: <Glyph.replay size={15} />, run: () => openReplayPicker() }] : []),
      { id: "theme", group: "Actions", label: "Toggle theme", keywords: "dark light mode", icon: <Icons.moon size={15} />, run: () => setTheme(resolvedDark() ? "light" : "dark") },
      { id: "theme-system", group: "Actions", label: "Theme: follow system", keywords: "dark light mode auto", icon: <Icons.monitor size={15} />, run: () => setTheme("system") },
      ...(ideas
        ? [
            { id: "next", group: "Actions" as const, label: "Next idea", keywords: "setup step", hint: "]", icon: <Icons.chevronUp size={15} style={{ transform: "rotate(90deg)" }} />, run: () => stepIdea(1) },
            { id: "prev", group: "Actions" as const, label: "Previous idea", keywords: "setup step", hint: "[", icon: <Icons.chevronUp size={15} style={{ transform: "rotate(-90deg)" }} />, run: () => stepIdea(-1) },
          ]
        : []),
      ...(panelOpen
        ? [
            { id: "max", group: "Actions" as const, label: maximized ? "Restore panel" : "Maximize panel", keywords: "bottom dock", icon: maximized ? <Icons.minimize size={15} /> : <Icons.maximize size={15} />, run: () => updateScreener({ maximized: !maximized }) },
            { id: "close", group: "Actions" as const, label: "Close panel", keywords: "bottom dock collapse", icon: <Icons.chevronDown size={15} />, run: () => updateScreener({ open: false, maximized: false }) },
          ]
        : []),
      { id: "brief", group: "Actions", label: "Today's brief", keywords: "morning pre-market", icon: <Icons.calendar size={15} />, run: () => router.push("/brief") },
      { id: "health", group: "Actions", label: "Health", keywords: "data freshness hub status budget errors", icon: <Icons.realtime size={15} />, run: () => router.push("/health") },
      { id: "keys", group: "Actions", label: "Keyboard shortcuts", keywords: "help keys", hint: "?", icon: <Glyph.info size={15} />, run: () => ui.openShortcuts() },
      { id: "signout", group: "Actions", label: "Sign out", keywords: "log out account", icon: <Icons.logout size={15} />, run: () => void signOut({ callbackUrl: "/auth/signin" }) },
    ];
    const chart: PaletteCommand[] = [
      ...FAVORITE_INTERVALS.map((value): PaletteCommand => ({
        id: `interval-${value}`,
        group: "Chart",
        label: `Interval: ${INTERVAL_META[value].title}`,
        keywords: INTERVAL_META[value].label,
        icon: value === interval ? <Icons.check size={15} /> : <Icons.candles size={15} />,
        run: () => updateActiveCell({ interval: value }),
      })),
      ...LAYOUTS.map((entry): PaletteCommand => ({
        id: `layout-${entry.id}`,
        group: "Chart",
        label: `Layout: ${entry.label}`,
        keywords: "charts grid split",
        icon: entry.id === layout ? <Icons.check size={15} /> : <Icons.sectors size={15} />,
        run: () => setLayout(entry.id),
      })),
      // Chart tools (#164): compare, link and sync, the magnet, the drawing tools in flyouts, every indicator.
      { id: "compare", group: "Chart", label: "Compare with symbol…", keywords: "overlay percent versus relative", icon: <Icons.plus size={15} />, run: () => ui.openSearch({ mode: "compare" }) },
      ...(compare
        ? [{ id: "compare-off", group: "Chart" as const, label: `Remove compare (${compare})`, keywords: "overlay percent", icon: <Icons.x size={15} />, run: () => updateCell(getState().activeCell, { compare: null }) }]
        : []),
      { id: "link", group: "Chart", label: `${linkSymbols ? "Unlink" : "Link"} symbol across charts`, keywords: "layout grid multi", icon: <Icons.link size={15} />, run: toggleLinkSymbols },
      { id: "sync", group: "Chart", label: `${syncCrosshair ? "Stop syncing" : "Sync"} crosshair across charts`, keywords: "layout grid multi", icon: <Icons.sync size={15} />, run: toggleSyncCrosshair },
      { id: "magnet", group: "Chart", label: `Magnet: ${magnet ? "off" : "snap drawings to OHLC"}`, keywords: "drawing snap", icon: <Icons.magnet size={15} />, run: toggleMagnet },
      ...PALETTE_TOOLS.map((tool): PaletteCommand => ({
        id: `draw-${tool}`,
        group: "Chart",
        label: `Draw: ${DRAWING_LABELS[tool]}`,
        keywords: "drawing tool",
        icon: <ToolIcon tool={tool} size={15} />,
        run: () => setTool(tool),
      })),
      ...INDICATOR_LIST.map((def): PaletteCommand => ({
        id: `indicator-${def.type}`,
        group: "Chart",
        label: `Indicator: ${def.name}`,
        keywords: `${def.type} add study`,
        icon: <Icons.indicators size={15} />,
        run: () => addIndicator(getState().activeCell, def.type),
      })),
    ];
    return [...tabs, ...panels, ...actions, ...chart];
  }, [ui, router, replaying, ideas, panelOpen, maximized, interval, layout, compare, linkSymbols, syncCrosshair, magnet]);

  const shown = useMemo<PaletteCommand[]>(() => {
    const found: PaletteCommand[] = (query.trim() ? symbols : []).map((item) => ({
      id: `symbol-${item.symbol}`,
      group: "Symbols",
      label: item.symbol,
      keywords: item.name,
      hint: item.type,
      icon: <span className="tx-palette-sym">{item.symbol.slice(0, 1)}</span>,
      run: () => updateActiveCell({ symbol: item.symbol }),
    }));
    // With no query: the tabs, panels and actions (the chart's intervals and layouts wait for a word).
    const rest = query.trim() ? filterCommands(commands, query) : commands.filter((command) => command.group !== "Chart");
    return [...found, ...rest];
  }, [symbols, commands, query]);

  // The cursor stays on a row as the list shrinks.
  const at = Math.max(0, Math.min(cursor, shown.length - 1));
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const run = (command: PaletteCommand | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  let lastGroup = "";
  return (
    <Modal title="Command palette" onClose={onClose} width={560}>
      <div className="tx-palette">
        <div className="tx-search-box">
          <Icons.search size={16} />
          <input
            autoFocus
            className="tx-search-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="tx-palette-list"
            aria-activedescendant={shown[at] ? `tx-palette-${shown[at].id}` : undefined}
            aria-label="Command"
            placeholder="Symbol, tab, panel or action"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setCursor(Math.min(shown.length - 1, at + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setCursor(Math.max(0, at - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(shown[at]);
              }
            }}
          />
        </div>
        <div className="tx-palette-list" id="tx-palette-list" role="listbox" aria-label="Commands" ref={listRef}>
          {shown.length === 0 && (
            <div className="tx-palette-empty" role="status">
              <Glyph.inbox size={18} />
              Nothing matches
            </div>
          )}
          {shown.map((command, index) => {
            const heading = command.group !== lastGroup ? command.group : null;
            lastGroup = command.group;
            return (
              <div key={command.id} role="presentation">
                {heading && (
                  <div className="tx-palette-group" role="presentation">
                    {heading}
                  </div>
                )}
                <div
                  id={`tx-palette-${command.id}`}
                  role="option"
                  aria-selected={index === at}
                  data-index={index}
                  className={cx("tx-palette-row", index === at && "is-cursor")}
                  onMouseMove={() => setCursor(index)}
                  onClick={() => run(command)}
                >
                  <span className="tx-palette-icon">{command.icon}</span>
                  <span className="tx-palette-label">{command.label}</span>
                  {command.group === "Symbols" && <span className="tx-palette-sub">{command.keywords}</span>}
                  {command.hint && <kbd className="tx-palette-hint">{command.hint}</kbd>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="tx-palette-foot" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> run</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </Modal>
  );
}

const SHORTCUTS: Array<{ group: string; rows: Array<[string[], string]> }> = [
  {
    group: "Anywhere",
    rows: [
      [["⌘", "K"], "Command palette"],
      [["A–Z"], "Symbol search"],
      [["/"], "Indicators"],
      [["["], "Previous idea"],
      [["]"], "Next idea"],
      [["?"], "These shortcuts"],
    ],
  },
  {
    group: "Chart",
    rows: [
      [["Alt", "T"], "Trend line"],
      [["Alt", "H"], "Horizontal line"],
      [["Alt", "F"], "Fibonacci"],
      [["Alt", "R"], "Rectangle"],
      [["Del"], "Delete the selected drawing"],
      [["Esc"], "Cancel a drawing"],
    ],
  },
  {
    group: "Replay",
    rows: [
      [["Alt", "["], "Previous session"],
      [["Alt", "]"], "Next session"],
      [["Alt", "⇧", "]"], "Next bar"],
      [["Alt", "P"], "Play or pause"],
      [["Alt", "J"], "Jump to a date"],
    ],
  },
];

/** The keyboard shortcuts (?), from the palette or the ? key. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} width={520}>
      <div className="tx-keys">
        {SHORTCUTS.map((block) => (
          <section key={block.group} aria-label={block.group}>
            <h3>{block.group}</h3>
            <dl>
              {block.rows.map(([keys, what]) => (
                <div key={what}>
                  <dt>
                    {keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
