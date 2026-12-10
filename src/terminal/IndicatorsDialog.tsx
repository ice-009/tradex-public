"use client";

import { useState } from "react";
import { INDICATOR_LIST, indicatorTitle, type IndicatorDef } from "@/core/indicators/indicators";
import { addIndicator, setTool, useTerminal } from "./store";
import { toggleFavoriteIndicator, usePrefs } from "./uiPrefs";
import { DIALOG_TOOLS, indicatorGroups, toolMatches, type DialogTool } from "./indicatorSearch";
import { Icons, ToolIcon } from "./icons";
import { Modal, useTerminalUI } from "./ui";

// The Indicators dialog: search, star favourites (listed first), add with a
// click. Two tools that are not indicators are found here too: compare a
// symbol (a % line) and the anchored-VWAP drawing.

const shortName = (def: IndicatorDef) => indicatorTitle({ id: "", type: def.type, params: {}, colors: {} });

export function IndicatorsDialog({ onClose }: { onClose: () => void }) {
  const activeCell = useTerminal((state) => state.activeCell);
  const indicators = useTerminal((state) => state.cells[state.activeCell].indicators);
  const compare = useTerminal((state) => state.cells[state.activeCell].compare ?? null);
  const favorites = usePrefs((prefs) => prefs.favoriteIndicators);
  const ui = useTerminalUI();
  const [query, setQuery] = useState("");

  const groups = indicatorGroups(INDICATOR_LIST, query, favorites, shortName);
  const tools = DIALOG_TOOLS.filter((tool) => toolMatches(tool, query));

  const runTool = (tool: DialogTool) => {
    onClose();
    if (tool.id === "compare") ui.openSearch({ mode: "compare" });
    else setTool("avwap");
  };

  return (
    <Modal title="Indicators" onClose={onClose} width={620}>
      <div className="tx-search-box">
        <Icons.search size={16} />
        <input
          autoFocus
          className="tx-search-input"
          placeholder="Search indicators"
          aria-label="Search indicators"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="tx-search-results">
        {groups.map((group) => (
          <div key={group.title} role="group" aria-label={group.title}>
            <div className="tx-section-label tx-section-pad">{group.title}</div>
            {group.items.map((def) => {
              const count = indicators.filter((indicator) => indicator.type === def.type).length;
              const starred = favorites.includes(def.type);
              return (
                <div key={def.type} className="tx-ind-row" data-indicator={def.type}>
                  <button type="button" className="tx-search-row" title={def.description} onClick={() => addIndicator(activeCell, def.type)}>
                    <span className="tx-ind-name">{def.name}</span>
                    <span className="tx-search-name">{def.description}</span>
                    {count > 0 && <span className="tx-tag tx-tag-index">{count} on chart</span>}
                    <Icons.plus size={15} />
                  </button>
                  <button
                    type="button"
                    className={`tx-ind-star ${starred ? "is-on" : ""}`}
                    aria-pressed={starred}
                    aria-label={`${starred ? "Remove" : "Add"} ${def.name} ${starred ? "from" : "to"} favourites`}
                    title={starred ? "Remove from favourites" : "Add to favourites"}
                    onClick={() => toggleFavoriteIndicator(def.type)}
                  >
                    <Icons.star size={15} filled={starred} />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
        {tools.length > 0 && (
          <div role="group" aria-label="Tools">
            <div className="tx-section-label tx-section-pad">Tools</div>
            {tools.map((tool) => (
              <button type="button" key={tool.id} className="tx-search-row" data-tool={tool.id} title={tool.description} onClick={() => runTool(tool)}>
                <span className="tx-ind-name">{tool.name}</span>
                <span className="tx-search-name">{tool.id === "compare" && compare ? `Now: ${compare}` : tool.description}</span>
                {tool.id === "compare" ? <Icons.plus size={15} /> : <ToolIcon tool="avwap" size={15} />}
              </button>
            ))}
          </div>
        )}
        {!groups.length && !tools.length && <div className="tx-section-label tx-section-pad">No indicators match “{query}”</div>}
      </div>
    </Modal>
  );
}
