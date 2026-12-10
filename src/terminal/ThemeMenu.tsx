"use client";

import { useRef, type KeyboardEvent } from "react";
import { Icons } from "./icons";
import { THEME_CHOICES, THEME_LABELS, type ThemeChoice } from "./themeBoot";
import { Dropdown } from "./ui";
import { setTheme, usePrefs } from "./uiPrefs";

// The theme switcher in the top bar: System / Light / Dark, saved in uiPrefs.
// An icon button; its name and tooltip say the current choice ("Theme: System").
// Keyboard: Enter or Space opens it with focus on the current choice; the arrow
// keys move between the choices and pick as they go (a radio group); Enter,
// Space or Escape closes it and focus returns to the button.

const THEME_ICONS: Record<ThemeChoice, (typeof Icons)["sun"]> = { system: Icons.monitor, light: Icons.sun, dark: Icons.moon };

const THEME_HINTS: Record<ThemeChoice, string> = {
  system: "Follow the light or dark setting of this device",
  light: "Paper-white panels and chart",
  dark: "Dark panels and chart",
};

export function ThemeMenu() {
  const choice = usePrefs((prefs) => prefs.theme);
  const Icon = THEME_ICONS[choice];
  return (
    <Dropdown
      title={`Theme: ${THEME_LABELS[choice]}`}
      label={`Theme: ${THEME_LABELS[choice]}`}
      align="right"
      className="tx-theme-btn"
      // Icon only (#146): the choice is the button's name and tooltip.
      trigger={<Icon size={16} />}
    >
      {(close) => <ThemeChoices choice={choice} close={close} />}
    </Dropdown>
  );
}

function ThemeChoices({ choice, close }: { choice: ThemeChoice; close: () => void }) {
  const group = useRef<HTMLDivElement>(null);

  const focusChoice = (next: ThemeChoice) => {
    setTheme(next);
    group.current?.querySelector<HTMLButtonElement>(`[data-theme-option="${next}"]`)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const index = THEME_CHOICES.indexOf(choice);
      focusChoice(THEME_CHOICES[(index + step + THEME_CHOICES.length) % THEME_CHOICES.length]);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusChoice(THEME_CHOICES[event.key === "Home" ? 0 : THEME_CHOICES.length - 1]);
    }
  };

  const closeAndReturn = () => {
    close();
    // The trigger is the menu's sibling button: put focus back on it.
    group.current?.closest(".tx-dropdown")?.querySelector<HTMLButtonElement>(".tx-theme-btn")?.focus();
  };

  return (
    <>
      <div className="tx-menu-group" id="tx-theme-label">
        Theme
      </div>
      <div ref={group} role="radiogroup" aria-labelledby="tx-theme-label" onKeyDown={onKeyDown}>
        {THEME_CHOICES.map((option) => {
          const Icon = THEME_ICONS[option];
          const checked = option === choice;
          return (
            <button
              type="button"
              role="radio"
              aria-checked={checked}
              key={option}
              data-theme-option={option}
              tabIndex={checked ? 0 : -1}
              // Focus lands on the current choice when the menu opens.
              ref={checked ? (node) => node?.focus({ preventScroll: true }) : undefined}
              className={`tx-menu-item ${checked ? "is-active" : ""}`}
              title={THEME_HINTS[option]}
              onClick={() => {
                setTheme(option);
                closeAndReturn();
              }}
            >
              <Icon size={15} />
              <span className="tx-theme-option-label">{THEME_LABELS[option]}</span>
              <span className="tx-check">{checked && <Icons.check size={14} />}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
