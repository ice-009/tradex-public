import type { ReactNode, SVGProps } from "react";

// The kit's own small glyphs (#145): state icons for EmptyState, Callout, InfoTip
// and Checks, and transport icons (play, pause, step) for replay controls. Same
// stroke style as src/terminal/icons.tsx; decorative (aria-hidden), so the
// control around a glyph carries the accessible name.

type GlyphProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...props }: GlyphProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
      {children}
    </svg>
  );
}

export const Glyph = {
  info: (p: GlyphProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <circle cx="12" cy="7.8" r="0.6" fill="currentColor" />
    </Svg>
  ),
  warning: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M12 3.5 2.8 19.5h18.4z" />
      <path d="M12 10v4.5" />
      <circle cx="12" cy="17" r="0.6" fill="currentColor" />
    </Svg>
  ),
  danger: (p: GlyphProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </Svg>
  ),
  check: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  ),
  cross: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  ),
  hold: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M9 6v12M15 6v12" />
    </Svg>
  ),
  dash: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M7 12h10" />
    </Svg>
  ),
  clock: (p: GlyphProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  ),
  moon: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
    </Svg>
  ),
  inbox: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M3 13l2.5-8h13L21 13v6H3z" />
      <path d="M3 13h5l1.5 2.5h5L16 13h5" />
    </Svg>
  ),
  refresh: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M20 11a8 8 0 0 0-14.5-4.5M4 4v3.5h3.5" />
      <path d="M4 13a8 8 0 0 0 14.5 4.5M20 20v-3.5h-3.5" />
    </Svg>
  ),
  replay: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5" />
      <path d="M4 4v4.5h4.5" />
      <path d="M10.5 9.5v5l4-2.5z" fill="currentColor" />
    </Svg>
  ),
  play: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
    </Svg>
  ),
  pause: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M8 5.5v13M16 5.5v13" strokeWidth={3} />
    </Svg>
  ),
  stepBack: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M6 5.5v13" />
      <path d="M18 5.5v13L9 12z" fill="currentColor" />
    </Svg>
  ),
  stepForward: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M18 5.5v13" />
      <path d="M6 5.5v13l9-6.5z" fill="currentColor" />
    </Svg>
  ),
  live: (p: GlyphProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9" />
    </Svg>
  ),
  chevronDown: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M6 9l6 6 6-6" />
    </Svg>
  ),
  chart: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M4 20V4M4 20h16" />
      <path d="M8 15l3.5-4 3 2.5L20 7" />
    </Svg>
  ),
  bell: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </Svg>
  ),
  book: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z" />
      <path d="M5 17a3 3 0 0 1 3-3h10.5" />
    </Svg>
  ),
  close: (p: GlyphProps) => (
    <Svg {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  ),
};

export type GlyphName = keyof typeof Glyph;
