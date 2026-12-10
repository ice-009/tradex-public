import { Fragment, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { cx, groupRuns } from "./logic";

// Select and Field (#145). Select is a native <select> (native keyboard, screen
// reader and phone pickers) dressed like the other inputs, with its label inside
// the box as a quiet prefix: "Sector  All sectors ▾". `hideLabel` keeps the label
// for assistive tech only. Field stacks a label over any input (.tx-input).

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
  disabled?: boolean;
  /** Options with the same group, next to each other, sit under one <optgroup>. */
  group?: string;
}

export interface SelectProps<T extends string | number> extends Omit<ComponentPropsWithoutRef<"select">, "value" | "onChange" | "children" | "size"> {
  /** The accessible name; shown as a prefix unless hideLabel. */
  label: string;
  hideLabel?: boolean;
  /** A shorter visible prefix ("Min R:R"); `label` stays the accessible name. */
  shortLabel?: string;
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** A disabled first option shown when `value` matches no option (e.g. "Custom"). */
  placeholder?: string;
  size?: "sm" | "md";
}

export function Select<T extends string | number>({ label, hideLabel = false, shortLabel, options, value, onChange, placeholder, size = "md", className, ...rest }: SelectProps<T>) {
  return (
    <label className={cx("tx-select", size === "sm" && "is-sm", className)}>
      {shortLabel && !hideLabel ? (
        <span className="tx-select-label" aria-hidden="true">
          {shortLabel}
        </span>
      ) : (
        <span className={hideLabel ? "tx-sr-only" : "tx-select-label"}>{label}</span>
      )}
      <select
        {...rest}
        aria-label={shortLabel && !hideLabel ? label : rest["aria-label"]}
        value={String(value)}
        onChange={(event) => {
          const picked = options.find((option) => String(option.value) === event.target.value);
          if (picked) onChange(picked.value);
        }}
      >
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {groupRuns(options).map((run, index) => {
          const items = run.options.map((option) => (
            <option key={String(option.value)} value={String(option.value)} disabled={option.disabled}>
              {option.label}
            </option>
          ));
          return run.group ? (
            <optgroup key={`${run.group}:${index}`} label={run.group}>
              {items}
            </optgroup>
          ) : (
            <Fragment key={`:${index}`}>{items}</Fragment>
          );
        })}
      </select>
    </label>
  );
}

export interface FieldProps {
  label: ReactNode;
  /** One input, select or textarea (style it with .tx-input). */
  children: ReactElement;
  /** A short note under the control (kept out of the accessible name). */
  hint?: ReactNode;
  className?: string;
}

export function Field({ label, children, hint, className }: FieldProps) {
  return (
    <div className={cx("tx-formfield", className)}>
      <label>
        <span className="tx-formfield-label">{label}</span>
        {children}
      </label>
      {hint && <span className="tx-formfield-hint">{hint}</span>}
    </div>
  );
}
