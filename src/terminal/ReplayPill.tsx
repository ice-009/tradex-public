"use client";

import { useEffect, useRef, useState } from "react";
import type { LiveStatus } from "@/client/marketData";
import { setAsOf, useTimeMachine } from "@/client/timeMachine";
import { ARCHIVE_START } from "@/core/backtest/phases";
import { DAY_MS, istParts } from "@/core/market/session";
import { isoDay } from "@/core/reference/timeMachine";
import { Button, Glyph, cx } from "./kit";
import { feedState, quickDays, shortDay } from "./shellModel";
import "./shell.css";

// The Time Machine's entry control in the top bar (#146), a pill:
//   live      ● Live ▾        the feed's state (Live, Delayed, End-of-day, Offline);
//                              a click opens "Replay a day": quick picks, a date, Replay
//   replaying ⟲ Replaying 13 Jun ▾ · Back to live
// The command palette opens the same popover (openReplayPicker).

const openers = new Set<() => void>();
/** Open the Replay popover from elsewhere (the command palette). */
export function openReplayPicker() {
  for (const open of openers) open();
}

const todayIso = () => isoDay(istParts().day);
/** The newest day to replay: yesterday (today is the live terminal). */
const latestPastDay = () => isoDay(istParts().day - DAY_MS);

export function ReplayPill({ status, endOfDay, statusTitle }: { status: LiveStatus; endOfDay: boolean; statusTitle: string }) {
  const asOf = useTimeMachine((state) => state.asOf);
  const shown = useTimeMachine((state) => (state.info ? isoDay(state.info.day) : null));
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    openers.add(show);
    return () => {
      openers.delete(show);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const year = Number(todayIso().slice(0, 4));
  const feed = feedState(status, endOfDay);
  const day = shown ?? asOf;

  return (
    <div className={cx("tx-replaypill", asOf ? "is-replay" : `tone-${feed.tone}`)} ref={root} data-testid="replay-pill">
      <button
        ref={trigger}
        type="button"
        className="tx-replaypill-main"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={asOf ? `Replaying ${day ? shortDay(day, year) : ""}: change day` : `${feed.label}: replay a past day`}
        title={asOf ? "Change the replay day" : `${statusTitle}\nClick to replay a past day`}
        onClick={() => setOpen((value) => !value)}
      >
        {asOf ? <Glyph.replay size={14} /> : <span className="tx-replaypill-dot" aria-hidden="true" />}
        <span className="tx-replaypill-text">{asOf ? <><span className="tx-replaypill-word">Replaying </span><b>{day ? shortDay(day, year) : ""}</b></> : feed.label}</span>
        <Glyph.chevronDown size={12} className="tx-replaypill-caret" />
      </button>
      {asOf && (
        <button type="button" className="tx-replaypill-live" onClick={() => setAsOf(null)} title="Back to the live terminal" aria-label="Back to live">
          <span className="tx-replaypill-livetext">Back to live</span>
          <Glyph.live size={14} className="tx-replaypill-liveicon" />
        </button>
      )}
      {open && <ReplayPopover asOf={asOf} onDone={() => setOpen(false)} />}
    </div>
  );
}

function ReplayPopover({ asOf, onDone }: { asOf: string | null; onDone: () => void }) {
  const [draft, setDraft] = useState(asOf ?? latestPastDay());
  const input = useRef<HTMLInputElement>(null);
  const picks = quickDays(todayIso());
  useEffect(() => input.current?.focus(), []);
  const go = (day: string) => {
    setAsOf(day);
    onDone();
  };
  return (
    <form
      className="tx-replaypop"
      role="dialog"
      aria-label="Replay a day"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft) go(draft);
      }}
    >
      <div className="tx-replaypop-head">
        <strong>Replay a day</strong>
        <span>Open the terminal at its close</span>
      </div>
      <div className="tx-replaypop-picks" role="group" aria-label="Quick picks">
        {picks.map((pick) => (
          <Button key={pick.label} size="sm" variant="ghost" pressed={draft === pick.day} onClick={() => setDraft(pick.day)} title={pick.day}>
            {pick.label}
          </Button>
        ))}
      </div>
      <label className="tx-replaypop-date">
        <Glyph.clock size={14} />
        <input
          ref={input}
          type="date"
          className="tx-input"
          aria-label="Replay day"
          min={isoDay(ARCHIVE_START)}
          max={latestPastDay()}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          required
        />
      </label>
      <div className="tx-replaypop-actions">
        {asOf && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Glyph.live size={14} />}
            onClick={() => {
              setAsOf(null);
              onDone();
            }}
          >
            Back to live
          </Button>
        )}
        <Button type="submit" variant="primary" size="sm" icon={<Glyph.replay size={14} />} disabled={!draft || draft === asOf}>
          Replay
        </Button>
      </div>
    </form>
  );
}
