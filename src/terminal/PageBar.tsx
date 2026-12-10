"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeMenu } from "./ThemeMenu";
import "./pages.css";

// The bar across the top of the terminal's own pages (/brief, /health; #146):
// the terminal's top-bar pattern, so leaving the terminal doesn't feel like
// another app. [TX ← Terminal] | Title · status ……… meta · actions · theme.

export interface PageBarProps {
  title: ReactNode;
  /** A Pill for the page's state (verdict, trading day). */
  status?: ReactNode;
  /** Quiet text on the right: when it was checked or built. */
  meta?: ReactNode;
  /** Controls on the right (at most one primary). */
  actions?: ReactNode;
}

export function PageBar({ title, status, meta, actions }: PageBarProps) {
  return (
    <header className="tx-pagebar">
      <Link href="/" className="tx-pagebar-back" title="Back to the terminal">
        <span className="tx-brand" aria-hidden="true">
          TX
        </span>
        <span>← Terminal</span>
      </Link>
      <span className="tx-pagebar-sep" aria-hidden="true" />
      <div className="tx-pagebar-title">
        <h1>{title}</h1>
        {status}
      </div>
      <span className="tx-pagebar-spacer" />
      {meta && <span className="tx-pagebar-meta">{meta}</span>}
      {actions}
      <ThemeMenu />
    </header>
  );
}
