import { Glyph } from "./glyphs";
import { cx, type CheckItem, type CheckState } from "./logic";

// Checks (#145): a row of pass / hold / fail icons, one per rule, instead of a
// table of "Clear" and "Held" words. Each check's detail is its tooltip and
// part of its accessible text.

const ICON = { pass: Glyph.check, hold: Glyph.hold, fail: Glyph.cross, unknown: Glyph.dash };
const WORD: Record<CheckState, string> = { pass: "pass", hold: "held", fail: "fail", unknown: "unknown" };

export function Checks({ items, label, className }: { items: readonly CheckItem[]; label: string; className?: string }) {
  return (
    <ul className={cx("tx-checks", className)} aria-label={label}>
      {items.map((item) => {
        const Icon = ICON[item.state];
        return (
          <li key={item.label} className={`is-${item.state}`} title={item.detail ? `${item.label}: ${item.detail}` : item.label}>
            <span className="tx-check-icon">
              <Icon size={12} />
            </span>
            <span className="tx-check-label">{item.label}</span>
            <span className="tx-sr-only">
              {" "}
              {WORD[item.state]}
              {item.detail ? `: ${item.detail}` : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
