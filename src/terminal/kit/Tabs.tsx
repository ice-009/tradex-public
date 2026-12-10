"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent } from "react";
import { cx, nextTab, revealOffset } from "./logic";

// Tabs (#145): a section's own sub-views (Rankings · Market · Evidence, a Value
// tab row…), one underline style. WAI-ARIA tabs: arrow keys, Home and End move
// and select; only the selected tab is in the Tab order. The strip scrolls
// sideways by itself when the panel is narrow, keeping the selected tab in view.
//
//   <Tabs id="flow" label="Flow views" items={[{ value: "a", label: "A", count: 3 }]} value={v} onChange={setV} />
//   <TabPanel tabsId="flow" value={v}>…</TabPanel>

export interface TabItem<T extends string> {
  value: T;
  label: string;
  /** A count badge (rows, alerts…); null or undefined shows none. */
  count?: number | null;
  disabled?: boolean;
}

export interface TabsProps<T extends string> {
  /** Shared with the TabPanel: ties each tab to the panel for assistive tech. */
  id: string;
  /** What the tabs switch between, e.g. "Flow views". */
  label: string;
  items: readonly TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export const tabId = (id: string, value: string) => `${id}-tab-${value}`;
export const tabPanelId = (id: string) => `${id}-panel`;

export function Tabs<T extends string>({ id, label, items, value, onChange, className }: TabsProps<T>) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el && tab) el.scrollLeft = revealOffset(el.scrollLeft, el.clientWidth, tab.offsetLeft, tab.offsetWidth);
  }, [value]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = items.findIndex((item) => item.value === value);
    const to = nextTab(current, event.key, items.map((item) => !item.disabled));
    if (to === null) return;
    event.preventDefault();
    onChange(items[to].value);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  }

  return (
    <div ref={strip} role="tablist" aria-label={label} className={cx("tx-tabs", className)} onKeyDown={onKeyDown}>
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={tabId(id, item.value)}
            aria-selected={selected}
            aria-controls={selected ? tabPanelId(id) : undefined}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            className="tx-tab"
            onClick={() => onChange(item.value)}
          >
            {item.label}
            {item.count !== undefined && item.count !== null && <span className="tx-tab-count">{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The content of the selected tab. Render one, for whichever tab is selected. */
export function TabPanel({ tabsId, value, className, children, ...rest }: { tabsId: string; value: string } & ComponentPropsWithoutRef<"div">) {
  return (
    <div {...rest} role="tabpanel" id={tabPanelId(tabsId)} aria-labelledby={tabId(tabsId, value)} className={className}>
      {children}
    </div>
  );
}
