"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icons } from "./icons";
import { overlaysOn, type OverlayItem } from "./overlayModel";

// The Overlays menu in the chart legend (#160): one quiet button that opens a list of
// switches (S/R zones, moving averages, volume, plan levels, dip supports, chart
// patterns, expected move). The menu stays open while switches are flipped; Escape,
// a click outside or the button close it and focus returns to the button. ↑/↓, Home
// and End move between the switches. Styles: chart.css (menu rows are the shared
// .tx-menu-item rows).

export function ChartOverlays({ items }: { items: OverlayItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = "ov-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitemcheckbox]")?.focus({ preventScroll: true });
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (root.current?.contains(document.activeElement)) button.current?.focus();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemcheckbox]") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "ArrowDown" ? (at + 1) % rows.length
      : event.key === "ArrowUp" ? (at - 1 + rows.length) % rows.length
      : event.key === "Home" ? 0
      : event.key === "End" ? rows.length - 1
      : null;
    if (next === null || !rows.length) return;
    event.preventDefault();
    rows[next].focus();
  };

  const on = overlaysOn(items);
  return (
    <div ref={root} className="tx-overlays">
      <button
        ref={button}
        type="button"
        className={`tx-overlays-btn ${open ? "is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label="Overlays"
        title={`Overlays: ${on} on`}
        onClick={() => setOpen((value) => !value)}
      >
        <Icons.eye size={14} />
        <span className="tx-overlays-label">Overlays</span>
        <Icons.chevronDown size={12} />
      </button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label="Overlays" className="tx-menu tx-menu-left tx-overlays-menu" onKeyDown={onMenuKey}>
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitemcheckbox"
              aria-checked={item.checked}
              aria-disabled={item.disabled ? true : false}
              title={item.title}
              data-testid={item.testId}
              {...Object.fromEntries(Object.entries(item.data ?? {}).map(([key, value]) => [`data-${key}`, value]))}
              className={`tx-menu-item ${item.disabled ? "is-disabled" : ""}`}
              onClick={() => {
                if (!item.disabled) item.onToggle();
              }}
            >
              <span className="tx-check">{item.checked && !item.disabled && <Icons.check size={14} />}</span>
              <span className="tx-overlays-name">{item.label}</span>
              {item.count !== undefined && <span className="tx-overlays-count">{item.count}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
