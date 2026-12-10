import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./logic";

// Buttons (#145) on the existing .tx-btn classes in globals.css: one primary
// action per view, secondary for the rest, ghost for quiet toolbar actions,
// danger for destructive ones. IconButton is the only way to make an icon-only
// button, and its `label` (the accessible name and the hover title) is required.

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "tx-btn-primary",
  secondary: "",
  ghost: "tx-btn-ghost",
  danger: "tx-btn-danger",
};

type NativeButton = Omit<ComponentPropsWithRef<"button">, "children">;

export interface ButtonProps extends NativeButton {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** A glyph before the text. */
  icon?: ReactNode;
  /** Shows a spinner and disables the button while an action runs. */
  busy?: boolean;
  /** A toggle (a filter chip): aria-pressed, tinted while on. */
  pressed?: boolean;
  children: ReactNode;
}

export function Button({ variant = "secondary", size = "md", icon, busy = false, pressed, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      aria-pressed={pressed}
      className={cx("tx-btn", VARIANT_CLASS[variant], size === "sm" && "tx-btn-sm", pressed && "is-on", className)}
    >
      {busy ? <span className="tx-spinner tx-spinner-sm" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<NativeButton, "aria-label"> {
  /** Accessible name and tooltip. Required: an icon alone says nothing to a screen reader. */
  label: string;
  icon: ReactNode;
  variant?: Exclude<ButtonVariant, "primary">;
  size?: ButtonSize;
  /** A toggle's state (aria-pressed). */
  pressed?: boolean;
}

export function IconButton({ label, icon, variant = "ghost", size = "md", pressed, className, type = "button", title, ...rest }: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      className={cx("tx-btn", "tx-btn-icon", VARIANT_CLASS[variant], size === "sm" && "tx-btn-sm", pressed && "is-on", className)}
    >
      {icon}
    </button>
  );
}
