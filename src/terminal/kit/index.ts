// The Tradex UI kit (#145): the shared panel components every section is built
// from. Import from "@/terminal/kit" only (not the files inside). The styles
// are in kit.css, loaded once by the root layout; components take tokens from
// src/app/globals.css. Usage and rules: "UI kit" in ARCHITECTURE.md; every
// component in every state: the /kit page (src/app/kit/page.tsx).

export { Button, IconButton, type ButtonProps, type ButtonSize, type ButtonVariant, type IconButtonProps } from "./Button";
export { Callout, type CalloutKind, type CalloutProps } from "./Callout";
export { Checks } from "./Checks";
export { DataTable, type DataTableProps } from "./DataTable";
export { EmptyState, type EmptyKind, type EmptyStateProps } from "./EmptyState";
export { Glyph, type GlyphName } from "./glyphs";
export { DivergingBar, ProgressRing, Sparkline, SplitBar, type DivergingBarProps, type ProgressRingProps, type SparklineProps, type SplitBarProps } from "./Graphics";
export { InfoTip, type InfoTipProps } from "./InfoTip";
export { cx, passedCount, placePopover, signed, toneOf, type CheckItem, type CheckState, type Tone } from "./logic";
export { PanelHeader, type PanelHeaderProps } from "./PanelHeader";
export { Disclosure, Section, type DisclosureProps, type SectionProps } from "./Section";
export { Segmented, type SegmentedOption, type SegmentedProps } from "./Segmented";
export { PriceRange, type PriceRangeProps } from "./PriceRange";
export { priceRangeLayout, type PriceRangeLayout } from "./rangeLayout";
export { Field, Select, type FieldProps, type SelectOption, type SelectProps } from "./Select";
export { Pill, Stat, StatRow, type PillProps, type StatProps } from "./Stat";
export { TabPanel, Tabs, type TabItem, type TabsProps } from "./Tabs";
