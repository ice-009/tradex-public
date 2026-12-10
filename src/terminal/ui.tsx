"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icons } from "./icons";

export interface TerminalUI {
  openSearch(options?: { query?: string; mode?: "chart" | "watchlist" | "compare" }): void;
  openIndicators(): void;
  openGuide(guide: "smc"): void;
  /** The ⌘K command palette (#146). */
  openPalette(): void;
  /** The keyboard shortcuts list (?). */
  openShortcuts(): void;
}

export const TerminalUIContext = createContext<TerminalUI>({
  openSearch: () => {},
  openIndicators: () => {},
  openGuide: () => {},
  openPalette: () => {},
  openShortcuts: () => {},
});

export const useTerminalUI = () => useContext(TerminalUIContext);

export function Modal({
  title,
  onClose,
  children,
  width = 520,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="tx-modal-backdrop" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="tx-modal" style={{ width }} role="dialog" aria-label={title}>
        <div className="tx-modal-head">
          <h2>{title}</h2>
          <button type="button" className="tx-icon-btn" onClick={onClose} aria-label="Close">
            <Icons.x size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Dropdown({
  trigger,
  title,
  children,
  align = "left",
  className = "",
  label,
}: {
  trigger: ReactNode;
  title?: string;
  /** Accessible name of the trigger when its content alone doesn't say what it opens. */
  label?: string;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape from inside the menu: hand focus back to the trigger, not to <body>.
      if (ref.current?.contains(document.activeElement)) buttonRef.current?.focus();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="tx-dropdown" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        className={`tx-tb-btn ${open ? "is-open" : ""} ${className}`}
        title={title}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </button>
      {open && <div className={`tx-menu tx-menu-${align}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
