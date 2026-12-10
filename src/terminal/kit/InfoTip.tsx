"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Glyph } from "./glyphs";
import { cx, placePopover } from "./logic";

// InfoTip (#145): a small ⓘ button that opens a short popover. Every
// explanation that used to sit on screen as a sentence moves here, closed by
// default. A native popover (top layer, so a scrolling panel never clips it;
// Escape and a click outside close it), placed under the button by
// placePopover(). The text stays in the DOM while closed, so the page's text
// and find-in-page still see it.

export interface InfoTipProps {
  /** The button's accessible name, e.g. "About the research gate". */
  label: string;
  /** A few short lines of text (phrasing content: it renders inside a span). */
  children: ReactNode;
  /** A different trigger glyph, e.g. a warning sign. */
  icon?: ReactNode;
  className?: string;
}

export function InfoTip({ label, children, icon, className }: InfoTipProps) {
  const id = "tip-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const el = tip.current;
    if (!el) return;
    const hide = (event?: Event) => {
      if (event?.target instanceof Node && el.contains(event.target)) return;
      if (el.matches(":popover-open")) el.hidePopover();
    };
    const place = () => {
      const anchor = button.current?.getBoundingClientRect();
      if (!anchor) return;
      const at = placePopover(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
      el.style.left = at.left + "px";
      el.style.top = at.top + "px";
      el.dataset.side = at.side;
    };
    const onToggle = (event: Event) => {
      const isOpen = (event as ToggleEvent).newState === "open";
      setOpen(isOpen);
      if (isOpen) {
        place();
        // A fixed popover would drift from its button: close on scroll or resize instead.
        window.addEventListener("scroll", hide, true);
        window.addEventListener("resize", hide);
      } else {
        delete el.dataset.side;
        window.removeEventListener("scroll", hide, true);
        window.removeEventListener("resize", hide);
      }
    };
    el.addEventListener("toggle", onToggle);
    return () => {
      el.removeEventListener("toggle", onToggle);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  return (
    <>
      <button ref={button} type="button" className={cx("tx-infotip", open && "is-open", className)} aria-label={label} title={label} aria-expanded={open} popoverTarget={id}>
        {icon ?? <Glyph.info size={14} />}
      </button>
      <span ref={tip} id={id} popover="auto" className="tx-infotip-pop">
        {children}
      </span>
    </>
  );
}
