// Window widths where the terminal's layout changes; they match the media queries
// in src/app/globals.css ("Sidebar becomes a drawer…" and "Phones").

/** At or below this width the sidebar is a drawer over the chart (iPad portrait). */
export const NARROW_MAX_WIDTH = 1100;

/** At or below this width an open bottom panel covers the chart, full width (#139). */
export const PHONE_MAX_WIDTH = 640;

/** True on a phone-width window, where an open bottom panel hides the chart. */
export const isPhoneWidth = () => typeof window !== "undefined" && window.matchMedia(`(max-width: ${PHONE_MAX_WIDTH}px)`).matches;
