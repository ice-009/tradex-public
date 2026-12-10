"use client";

import type { BacktestInfoResponse, BacktestRequest } from "@/contracts/api";
import { COST_PRESETS, type CostPresetId } from "@/core/backtest/costs";
import { ARCHIVE_START, MARKET_PHASES, phaseById } from "@/core/backtest/phases";
import { HOLD_BARS } from "@/core/screener/backtest";
import { SCREENS, SCREEN_GROUPS } from "@/core/screener/screens";
import { formatDate, fromInputDate, toInputDate } from "./BacktestFormat";
import { Button, DataTable, Disclosure, Field, Pill, ProgressRing, Section, Segmented, Select, Stat, StatRow } from "./kit";
import type { ReactNode } from "react";
import { EmptyState, IconButton, PanelHeader, type SegmentedOption } from "./kit";
import { periodTrack, type PeriodTrack } from "./BacktestForm.logic";
import { Icons } from "./icons";
import { updateScreener } from "./store";

export const UNIVERSES = [
  { id: "nifty50", label: "Nifty 50" },
  { id: "nifty200", label: "Nifty 200" },
  { id: "fno", label: "F&O stocks" },
  { id: "nifty500", label: "Nifty 500" },
];

/** "phase": one of MARKET_PHASES (src/core/backtest/phases.ts), in `phase`. */
export type PeriodPreset = "all" | "9m" | "6m" | "3m" | "custom" | "phase";

export interface BacktestForm {
  screenIds: string[];
  universe: string;
  period: PeriodPreset;
  /** Custom period (day keys): any dates back to NSE's first session (1994). */
  from: number | null;
  to: number | null;
  /** The market phase picked (period "phase"). */
  phase?: string | null;
  /** "" = each strategy's default holding period. */
  hold: string;
  capital: number;
  riskPct: number;
  maxPositions: number;
  maxLeverage: number;
  entry: BacktestRequest["entry"];
  costPreset: CostPresetId;
  /** "" = the preset's slippage. */
  slippagePct: string;
  sizing: BacktestRequest["sizing"];
  oosFraction: number;
}

export const DEFAULT_FORM: BacktestForm = {
  screenIds: ["swing-ema-pullback", "pos-52w-high"],
  universe: "fno",
  period: "all",
  from: null,
  to: null,
  hold: "",
  capital: 10_00_000,
  riskPct: 1,
  maxPositions: 5,
  maxLeverage: 4,
  entry: "signal-close",
  costPreset: "futures-2026",
  slippagePct: "",
  sizing: "lots",
  oosFraction: 0.3,
};

const PERIODS: Array<{ id: Exclude<PeriodPreset, "phase">; label: string; days?: number }> = [
  { id: "all", label: "All" },
  { id: "9m", label: "9M", days: 274 },
  { id: "6m", label: "6M", days: 183 },
  { id: "3m", label: "3M", days: 92 },
  { id: "custom", label: "Custom" },
];

/**
 * The period a form asks for, resolved against the stored sessions. `sessions`
 * is null for a period reaching before the stored 5 years (`long`): those bars
 * are read from the Market Data Hub for the run.
 */
export function resolvePeriod(form: BacktestForm, info: BacktestInfoResponse | null): { from: number | null; to: number | null; sessions: number | null; long: boolean } {
  const dates = info?.history?.dates ?? [];
  const phase = form.period === "phase" ? phaseById(form.phase ?? "") : null;
  if (phase) {
    const to = phase.to ?? dates.at(-1) ?? null;
    const long = !dates.length || phase.from < dates[0];
    return { from: phase.from, to, sessions: long ? null : dates.filter((d) => d >= phase.from && (to === null || d <= to)).length, long };
  }
  if (!dates.length) return { from: null, to: null, sessions: null, long: false };
  if (form.period === "all") return { from: null, to: null, sessions: dates.length, long: false };
  if (form.period === "custom") {
    const from = Math.max(ARCHIVE_START, form.from ?? dates[0]);
    const to = form.to ?? dates.at(-1)!;
    const long = from < dates[0];
    return { from, to, sessions: long ? null : dates.filter((d) => d >= from && d <= to).length, long };
  }
  const days = PERIODS.find((p) => p.id === form.period)?.days ?? 0;
  const to = dates.at(-1)!;
  const from = dates.find((d) => d >= to - days * 86_400_000) ?? dates[0];
  return { from, to, sessions: dates.filter((d) => d >= from).length, long: false };
}

export function requestFrom(form: BacktestForm, info: BacktestInfoResponse | null): BacktestRequest {
  const period = resolvePeriod(form, info);
  const slip = Number(form.slippagePct);
  return {
    universe: form.universe,
    screenIds: form.screenIds,
    from: period.from,
    to: period.to,
    holdBars: form.hold && Number(form.hold) > 0 ? Number(form.hold) : null,
    capital: form.capital,
    riskPct: form.riskPct,
    maxPositions: form.maxPositions,
    maxLeverage: form.maxLeverage,
    entry: form.entry,
    costPreset: form.costPreset,
    slippage: form.slippagePct !== "" && Number.isFinite(slip) ? { mode: "pct", value: slip } : undefined,
    sizing: form.sizing,
    oosFraction: form.oosFraction,
  };
}

const pct = (fraction: number, digits = 4) => `${(fraction * 100).toFixed(digits).replace(/\.?0+$/, "")}%`;
const holdText = (group: (typeof SCREEN_GROUPS)[number]["id"], nextOpen: boolean) => (nextOpen ? "next open" : `${HOLD_BARS[group]}d`);

export function BacktestFormView({
  form,
  onChange,
  info,
  running,
  onRun,
}: {
  form: BacktestForm;
  onChange: (patch: Partial<BacktestForm>) => void;
  info: BacktestInfoResponse | null;
  running: boolean;
  onRun: () => void;
}) {
  const selected = new Set(form.screenIds);
  const toggle = (id: string) => onChange({ screenIds: selected.has(id) ? form.screenIds.filter((s) => s !== id) : [...form.screenIds, id] });
  const period = resolvePeriod(form, info);
  const dates = info?.history?.dates ?? [];
  const preset = COST_PRESETS[form.costPreset];
  const model = preset.model;
  const stored = info?.history ? { from: info.history.from, to: info.history.to } : null;
  const track = periodTrack(stored, { from: period.from, to: period.to });
  const lastDay = dates.at(-1);

  return (
    <RunForm
      label="Backtest settings"
      onSubmit={() => {
        if (!running && form.screenIds.length) onRun();
      }}
      footer={
        <RunButton running={running} disabled={!form.screenIds.length}>
          {running ? "Running…" : `Run backtest (${form.screenIds.length})`}
        </RunButton>
      }
    >
      <Section
        variant="plain"
        title="Strategies"
        meta={<Pill tone={form.screenIds.length ? "accent" : "neutral"}>{form.screenIds.length} selected</Pill>}
        info="Each screen is replayed over the stored daily history. Its signals trade as one account: your risk per trade, a cap on open positions (best score first), one position per stock, NSE futures costs. Hover a strategy for what it looks for."
      >
        <div className="tx-bt-groups">
          {SCREEN_GROUPS.map((group) => {
            const screens = SCREENS.filter((screen) => screen.group === group.id);
            const picked = screens.filter((screen) => selected.has(screen.id)).length;
            const all = picked === screens.length;
            return (
              <div key={group.id} className={`tx-bt-group tx-hz-${group.id}`} role="group" aria-label={group.label}>
                <div className="tx-bt-group-head">
                  <span className="tx-hz-dot" aria-hidden="true" />
                  <span className="tx-bt-group-name">{group.label}</span>
                  <span className="tx-bt-group-hold" title="Holding period">
                    {holdText(group.id, screens.every((screen) => screen.exit === "next-open"))}
                  </span>
                  <ProgressRing value={picked} max={screens.length} size={22} label={`${picked} of ${screens.length} selected`} tone={picked ? "accent" : "neutral"} className="tx-bt-group-ring" />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="tx-bt-group-all"
                    aria-label={`${all ? "Clear" : "Select all"}: ${group.label}`}
                    onClick={() =>
                      onChange({
                        screenIds: all ? form.screenIds.filter((id) => !screens.some((s) => s.id === id)) : [...new Set([...form.screenIds, ...screens.map((s) => s.id)])],
                      })
                    }
                  >
                    {all ? "Clear" : "Select all"}
                  </Button>
                </div>
                {screens.map((screen) => (
                  <label key={screen.id} className="tx-bt-check" title={screen.summary}>
                    <input type="checkbox" checked={selected.has(screen.id)} onChange={() => toggle(screen.id)} />
                    <span>{screen.name}</span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </Section>

      <Section
        variant="plain"
        title="Data"
        info={
          <>
            Up to 5 years of daily bars are stored from the Market Data Hub. Signals need ≥60 sessions of warm-up (200+ for the 200-day average or 52-week high), so the first
            months only warm up. A period before the stored years reads the hub&apos;s NSE archive for the run (with ~15 months of warm-up): about 6 s for the 2008 crash, 25 s
            per decade, 1½ minutes for 1994–2026.
            <br />
            {MARKET_PHASES.map((entry) => (
              <span key={entry.id}>
                <br />
                <b>{entry.label}</b>: {entry.note}
              </span>
            ))}
          </>
        }
      >
        <div className="tx-stack tx-bt-stack">
          <Select label="Universe" className="tx-bt-fill" options={UNIVERSES.map((u) => ({ value: u.id, label: u.label }))} value={form.universe} onChange={(universe) => onChange({ universe })} />
          <PeriodControls
            options={PERIODS.map((p) => ({ value: p.id, label: p.label, ariaLabel: p.id === "all" ? "All stored" : undefined, title: p.id === "all" ? "Every stored session" : undefined }))}
            value={form.period}
            onChange={(id) => onChange({ period: id })}
            phase={form.phase ?? null}
            onPhase={(id) => onChange({ period: "phase", phase: id })}
            dates={
              form.period === "custom" && lastDay !== undefined ? (
                <DateRange
                  from={toInputDate(form.from ?? dates[0])}
                  to={toInputDate(form.to ?? lastDay)}
                  min={toInputDate(ARCHIVE_START)}
                  max={toInputDate(lastDay)}
                  onFrom={(value) => {
                    const t = fromInputDate(value);
                    if (Number.isFinite(t)) onChange({ from: t });
                  }}
                  onTo={(value) => {
                    const t = fromInputDate(value);
                    if (Number.isFinite(t)) onChange({ to: t });
                  }}
                />
              ) : null
            }
          />
          {info?.history ? (
            <>
              {track && <PeriodTrackView track={track} />}
              <StatRow className="tx-bt-coverage">
                <Stat size="sm" label="Sessions" value={period.sessions !== null ? period.sessions.toLocaleString("en-IN") : "Archive"} sub={period.sessions !== null && form.period !== "all" ? `of ${info.history.sessions.toLocaleString("en-IN")}` : undefined} tone={period.long ? "warn" : undefined} />
                <Stat size="sm" label="Stocks" value={`${info.covered}/${info.symbols}`} />
                {period.long && period.from !== null && <Stat size="sm" label="From" value={formatDate(period.from)} sub="slower run" tone="warn" />}
              </StatRow>
            </>
          ) : (
            <p className="tx-bt-quiet">{info ? "No stored history yet" : "Reading stored history…"}</p>
          )}
        </div>
      </Section>

      <Section
        variant="plain"
        title="Account"
        info={
          <>
            <b>Max leverage</b>: open position value may not exceed equity × this. Stock-futures margin is about 20–25% of the contract, so 4× is about fully margined.
            <br />
            <b>Hold</b>: sessions to hold before exiting at the close. Blank = each strategy&apos;s default (BTST 1, swing 10, 15–30 days 25, results 10).
            <br />
            <b>Entry</b>: the signal day&apos;s close (3:15–3:25 PM) or the next session&apos;s open.
            <br />
            <b>Out-of-sample</b>: the last part of the period is held out to check whether results hold up.
          </>
        }
      >
        <div className="tx-bt-grid2">
          <Field label="Capital ₹">
            <input className="tx-input" type="number" min={10000} step={10000} value={form.capital} onChange={(event) => onChange({ capital: Number(event.target.value) })} />
          </Field>
          <Field label="Risk % / trade">
            <input className="tx-input" type="number" min={0.05} max={10} step={0.05} value={form.riskPct} onChange={(event) => onChange({ riskPct: Number(event.target.value) })} />
          </Field>
          <Field label="Max positions">
            <input className="tx-input" type="number" min={1} max={50} step={1} value={form.maxPositions} onChange={(event) => onChange({ maxPositions: Number(event.target.value) })} />
          </Field>
          <Field label="Max leverage ×">
            <input className="tx-input" type="number" min={0.5} max={10} step={0.5} value={form.maxLeverage} onChange={(event) => onChange({ maxLeverage: Number(event.target.value) })} />
          </Field>
          <Field label="Hold (sessions)">
            <input className="tx-input" type="number" min={1} max={60} step={1} placeholder="Default" value={form.hold} onChange={(event) => onChange({ hold: event.target.value })} />
          </Field>
        </div>
        <div className="tx-stack tx-bt-stack tx-bt-rows">
          <FormRow label="Entry">
            <Segmented
              label="Entry"
              size="sm"
              options={[
                { value: "signal-close", label: "Close", title: "Signal close (3:15–3:25 PM)" },
                { value: "next-open", label: "Next open" },
              ]}
              value={form.entry}
              onChange={(entry) => onChange({ entry })}
            />
          </FormRow>
          <FormRow label="Size in">
            <Segmented
              label="Size in"
              size="sm"
              options={[
                { value: "lots", label: "Lots", title: "Whole futures lots" },
                { value: "shares", label: "Shares" },
              ]}
              value={form.sizing}
              onChange={(sizing) => onChange({ sizing })}
            />
          </FormRow>
          <FormRow label="Hold out">
            <Segmented
              label="Out-of-sample"
              size="sm"
              options={[0.2, 0.3, 0.4].map((value) => ({ value, label: `${Math.round(value * 100)}%`, title: `Last ${Math.round(value * 100)}% of the period` }))}
              value={form.oosFraction}
              onChange={(oosFraction) => onChange({ oosFraction })}
            />
          </FormRow>
        </div>
      </Section>

      <Section variant="plain" title="Costs" info={preset.note}>
        <div className="tx-stack tx-bt-stack">
          <Select
            label="Cost model"
            shortLabel="Model"
            className="tx-bt-fill"
            options={(Object.keys(COST_PRESETS) as CostPresetId[]).map((id) => ({ value: id, label: COST_PRESETS[id].label }))}
            value={form.costPreset}
            onChange={(costPreset) => onChange({ costPreset })}
          />
          <Field label="Slippage % / leg">
            <input
              className="tx-input"
              type="number"
              min={0}
              max={2}
              step={0.01}
              placeholder={String(model.slippage.value)}
              value={form.slippagePct}
              onChange={(event) => onChange({ slippagePct: event.target.value })}
            />
          </Field>
          <Disclosure summary="Cost breakdown">
            <DataTable dense caption="Cost breakdown">
              <tbody>
                <tr>
                  <th scope="row">Brokerage</th>
                  <td className="is-num">
                    ₹{model.brokeragePerOrder}/order{model.brokeragePct ? ` or ${pct(model.brokeragePct)} if lower` : ""}
                  </td>
                </tr>
                <tr>
                  <th scope="row">STT (sell)</th>
                  <td className="is-num">{pct(model.sttSell)}</td>
                </tr>
                <tr>
                  <th scope="row">NSE txn + IPFT</th>
                  <td className="is-num">{pct(model.exchange, 5)} / leg</td>
                </tr>
                <tr>
                  <th scope="row">SEBI fee</th>
                  <td className="is-num">{pct(model.sebi, 5)} / leg</td>
                </tr>
                <tr>
                  <th scope="row">Stamp (buy)</th>
                  <td className="is-num">{pct(model.stampBuy)}</td>
                </tr>
                <tr>
                  <th scope="row" title="On brokerage + txn + SEBI">
                    GST
                  </th>
                  <td className="is-num">{pct(model.gst, 0)}</td>
                </tr>
                <tr>
                  <th scope="row" title="Each leg, against you">
                    Slippage
                  </th>
                  <td className="is-num">{form.slippagePct !== "" ? form.slippagePct : model.slippage.value}% / leg</td>
                </tr>
              </tbody>
            </DataTable>
          </Disclosure>
        </div>
      </Section>
    </RunForm>
  );
}

export function RunHeader({ title, status, formOpen, onToggleForm, maximized }: { title: string; status?: ReactNode; formOpen: boolean; onToggleForm: () => void; maximized: boolean }) {
  return (
    <PanelHeader
      title={title}
      subtitle={status}
      actions={
        <>
          <IconButton label="Settings" pressed={formOpen} icon={<Icons.gear size={15} />} onClick={onToggleForm} />
          {!maximized && <IconButton label="Maximize panel" icon={<Icons.maximize size={15} />} onClick={() => updateScreener({ maximized: true })} />}
        </>
      }
    />
  );
}

/** The settings column: its controls scroll; the Run button sits in a footer below them. */
export function RunForm({ label, onSubmit, footer, children }: { label: string; onSubmit: () => void; footer: ReactNode; children: ReactNode }) {
  return (
    <form
      className="tx-bt-form"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="tx-bt-form-scroll">{children}</div>
      <div className="tx-bt-form-foot">{footer}</div>
    </form>
  );
}

/** A label on the left, its control on the right: one line per setting. */
export function FormRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tx-bt-row">
      <span className="tx-bt-row-label">{label}</span>
      {children}
    </div>
  );
}

/** Period presets (Segmented), a market phase (Select) and, for Custom, two dates. */
export function PeriodControls<T extends string>({
  options,
  value,
  onChange,
  phase,
  onPhase,
  dates,
}: {
  options: readonly SegmentedOption<T>[];
  /** The picked preset; a value no option has (the phase) leaves none pressed. */
  value: T | "phase";
  onChange: (value: T) => void;
  phase: string | null;
  onPhase: (id: string) => void;
  /** Shown for the Custom preset. */
  dates?: ReactNode;
}) {
  return (
    <div className="tx-bt-period">
      <Segmented label="Period" size="sm" className="tx-bt-fill" options={options} value={value as T} onChange={onChange} />
      <Select
        label="Market phase"
        shortLabel="Phase"
        size="sm"
        className="tx-bt-fill"
        placeholder="Pick a phase"
        options={MARKET_PHASES.map((entry) => ({ value: entry.id, label: entry.label }))}
        value={value === "phase" && phase ? phase : ""}
        onChange={onPhase}
      />
      {dates}
    </div>
  );
}

/** Two date inputs, From and To. */
export function DateRange({ from, to, min, max, onFrom, onTo }: { from: string; to: string; min?: string; max?: string; onFrom: (value: string) => void; onTo: (value: string) => void }) {
  return (
    <div className="tx-bt-dates">
      <input type="date" className="tx-input" aria-label="From" min={min} max={max} value={from} onChange={(event) => onFrom(event.target.value)} />
      <span className="tx-dim" aria-hidden="true">
        →
      </span>
      <input type="date" className="tx-input" aria-label="To" min={min} max={max} value={to} onChange={(event) => onTo(event.target.value)} />
    </div>
  );
}

/** The stored history (quiet) and the selected period (accent; warn where it reaches into the archive). */
export function PeriodTrackView({ track }: { track: PeriodTrack }) {
  const label = `Selected ${formatDate(track.from)} – ${formatDate(track.to)}${track.archive ? ", reaching before the stored history" : ""}`;
  return (
    <div className="tx-bt-track" role="img" aria-label={label} title={label}>
      <div className="tx-bt-track-bar">
        {track.stored && <span className="is-stored" style={{ left: `${track.stored.left}%`, width: `${track.stored.width}%` }} />}
        <span className={track.archive ? "is-selected is-archive" : "is-selected"} style={{ left: `${track.selected.left}%`, width: `${Math.max(1, track.selected.width)}%` }} />
      </div>
      <div className="tx-bt-track-ends">
        <span>{formatDate(track.from)}</span>
        <span>{formatDate(track.to)}</span>
      </div>
    </div>
  );
}

/** The Run button: primary, full width, busy while running. */
export function RunButton({ running, disabled, children }: { running: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <Button type="submit" variant="primary" className="tx-bt-runbtn" busy={running} disabled={disabled}>
      {children}
    </Button>
  );
}

/**
 * Before the first run, and while it runs: a ghost of the results layout with
 * the message on top, so the panel shows what is coming instead of a paragraph.
 */
export function GhostResults({ kind, children }: { kind: "backtest" | "lab"; children: ReactNode }) {
  return (
    <div className="tx-bt-ghostwrap">
      <div className="tx-bt-ghost" aria-hidden="true">
        {kind === "backtest" ? (
          <>
            <div className="tx-bt-ghost-tiles">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="tx-bt-ghost-tile">
                  <i />
                  <b />
                </span>
              ))}
            </div>
            <svg className="tx-bt-ghost-chart" viewBox="0 0 400 100" preserveAspectRatio="none">
              <path d="M0,80 L40,74 L80,78 L120,60 L160,64 L200,46 L240,52 L280,34 L320,40 L360,22 L400,18" />
            </svg>
          </>
        ) : (
          <svg className="tx-bt-ghost-bars" viewBox="0 0 400 100" preserveAspectRatio="none">
            {[22, 34, 48, 62, 80].map((h, i) => (
              <rect key={i} x={28 + i * 76} y={100 - h} width={44} height={h} rx={3} />
            ))}
          </svg>
        )}
        <div className="tx-bt-ghost-rows">
          {[0, 1, 2].map((i) => (
            <span key={i} />
          ))}
        </div>
      </div>
      <div className="tx-bt-ghost-msg">{children}</div>
    </div>
  );
}

/** The running state, before any result is on screen. */
export function RunningState({ title, elapsed, note }: { title: string; elapsed: number; note?: string | null }) {
  return (
    <EmptyState kind="loading" title={title}>
      <span className="tx-bt-elapsed">{elapsed} s</span>
      {note ? ` · ${note}` : null}
    </EmptyState>
  );
}
