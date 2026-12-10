"use client";

import "./backtest.css";
import "./lab.css";
import { useEffect, useRef, useState } from "react";
import type { LabRequest, LabResponse } from "@/contracts/api";
import { api } from "@/client/api";
import { COST_PRESETS, type CostPresetId } from "@/core/backtest/costs";
import { ARCHIVE_START, MARKET_PHASES, phaseById } from "@/core/backtest/phases";
import { LAB_SIGNALS, findSignal, type SignalGroup } from "@/core/lab/signals";
import { useTerminal } from "./store";
import { UNIVERSES } from "./BacktestForm";
import { fromInputDate, toInputDate } from "./BacktestFormat";
import { LabResults } from "./LabResults";
import { Button, EmptyState, Field, InfoTip, Pill, Section, Segmented, Select } from "./kit";
import { DateRange, GhostResults, PeriodControls, PeriodTrackView, RunButton, RunForm, RunHeader, RunningState } from "./BacktestForm";
import { firstClause, periodTrack, toggleSorted } from "./BacktestForm.logic";

// The Signal Lab (issue #22): pick a signal — a built-in one or any screen —
// a period and horizons, run it on the server (POST /api/lab/run), read the
// report. The CLI (`npm run lab`) prints the same report. The form and the last
// result live at module level so switching dock tabs doesn't lose them. Built
// on the UI kit and the run-panel parts it shares with Backtest (#149).

const FORM_KEY = "tradex.lab.form";

type Period = "stored" | "2010" | "1994" | "custom" | "phase";

interface LabForm {
  signal: string;
  /** Parameters per signal id (so switching signals keeps each one's settings). */
  params: Record<string, Record<string, number>>;
  universe: string;
  period: Period;
  phase: string;
  from: number | null;
  to: number | null;
  horizons: number[];
  quantiles: number;
  costPreset: CostPresetId;
}

const DEFAULT_FORM: LabForm = {
  signal: "momentum-12-1",
  params: {},
  universe: "fno",
  period: "stored",
  phase: MARKET_PHASES[0].id,
  from: null,
  to: null,
  horizons: [1, 5, 10, 21],
  quantiles: 5,
  costPreset: "futures-2026",
};

const PERIODS: Array<{ id: Exclude<Period, "phase">; label: string; title: string }> = [
  { id: "stored", label: "5Y", title: "The stored 5 years of daily bars" },
  { id: "2010", label: "Since 2010", title: "From 1 Jan 2010, read from the hub's archive (slower)" },
  { id: "1994", label: "Since 1994", title: "From NSE's first session, read from the hub's archive (slowest)" },
  { id: "custom", label: "Custom", title: "Any dates back to 1994" },
];
const BUCKETS = [
  { value: 3, label: "Terciles" },
  { value: 5, label: "Quintiles" },
  { value: 10, label: "Deciles" },
];
const YEAR_MS = 365.25 * 86_400_000;

const HORIZONS = [1, 2, 3, 5, 10, 15, 21, 42, 63];

const GROUPS: Array<{ id: SignalGroup; label: string }> = [
  { id: "built-in", label: "Built-in signals" },
  { id: "sector", label: "Sector rotation" },
  { id: "screen", label: "Screens: matched vs the rest" },
  { id: "screen-score", label: "Screens: score among matches" },
];
const SIGNAL_OPTIONS = GROUPS.flatMap((group) =>
  LAB_SIGNALS.filter((entry) => entry.group === group.id).map((entry) => ({
    value: entry.id,
    label: entry.group === "screen-score" ? entry.name.replace(/ \(score\)$/, "") : entry.name,
    group: group.label,
  })),
);

const saved: { form: LabForm | null; result: LabResponse | null } = { form: null, result: null };

function loadForm(): LabForm {
  if (saved.form) return saved.form;
  try {
    const raw = window.localStorage.getItem(FORM_KEY);
    if (raw) {
      const form = { ...DEFAULT_FORM, ...(JSON.parse(raw) as Partial<LabForm>) };
      return findSignal(form.signal) ? form : { ...form, signal: DEFAULT_FORM.signal };
    }
  } catch {
    // Storage blocked or corrupt: defaults.
  }
  return DEFAULT_FORM;
}

const DAY_2010 = Date.UTC(2010, 0, 1);

function requestFrom(form: LabForm): LabRequest {
  const phase = form.period === "phase" ? phaseById(form.phase) : null;
  const [from, to] =
    form.period === "2010"
      ? [DAY_2010, null]
      : form.period === "1994"
        ? [ARCHIVE_START, null]
        : phase
          ? [phase.from, phase.to]
          : form.period === "custom"
            ? [form.from, form.to]
            : [null, null];
  return {
    universe: form.universe,
    signal: form.signal,
    params: form.params[form.signal] ?? {},
    from,
    to,
    horizons: form.horizons,
    quantiles: form.quantiles,
    costPreset: form.costPreset,
  };
}

export function LabPanel() {
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const [form, setForm] = useState<LabForm>(DEFAULT_FORM);
  const [ready, setReady] = useState(false);
  const [today, setToday] = useState(0);
  const [result, setResult] = useState<LabResponse | null>(saved.result);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [formOpen, setFormOpen] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore from browser storage
    setForm(loadForm());
    setToday(Date.now());
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    saved.form = form;
    try {
      window.localStorage.setItem(FORM_KEY, JSON.stringify(form));
    } catch {
      // Not saved; the form still works.
    }
  }, [form, ready]);

  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setElapsed(0);
    setError(null);
    api
      .lab(requestFrom(form), controller.signal)
      .then((response) => {
        if (response.status === "error") {
          setError(response.error);
          return;
        }
        saved.result = response;
        setResult(response);
        requestAnimationFrame(() => mainRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "The Lab run failed.");
      })
      .finally(() => {
        if (abortRef.current === controller) setRunning(false);
      });
  };

  const onChange = (patch: Partial<LabForm>) => setForm((current) => ({ ...current, ...patch }));
  const ok = result?.status === "ready" ? result : null;
  const signal = findSignal(form.signal);
  const params = form.params[form.signal] ?? {};
  const long = form.period !== "stored";

  const status = running ? `Running · ${elapsed} s` : ok ? `${ok.report.signal.name} · ${ok.report.period.days} sessions · ${ok.report.universe.symbols} stocks` : undefined;
  // Where the period sits between NSE's first session and today (the stored years are the last five).
  const span = requestFrom(form);
  const track = today ? periodTrack({ from: today - 5 * YEAR_MS, to: today }, { from: span.from ?? today - 5 * YEAR_MS, to: span.to ?? today }) : null;
  const showForm = (
    <Button size="sm" onClick={() => setFormOpen(true)}>
      Show settings
    </Button>
  );

  return (
    <section className="tx-scr tx-bt tx-lab" aria-label="Signal Lab" style={{ height: maximized ? undefined : `min(${height}px, 42vh)` }}>
      <RunHeader title="Signal Lab" status={status} formOpen={formOpen} onToggleForm={() => setFormOpen(!formOpen)} maximized={maximized} />
      {running && (
        <div className="tx-scr-progress tx-bt-progress">
          <div />
        </div>
      )}
      <div className={`tx-bt-body ${formOpen ? "" : "is-form-hidden"}`}>
        {formOpen && (
          <RunForm
            label="Signal Lab settings"
            onSubmit={() => {
              if (!running && form.horizons.length) run();
            }}
            footer={
              <RunButton running={running} disabled={!form.horizons.length}>
                {running ? "Running…" : "Run signal test"}
              </RunButton>
            }
          >
            <Section variant="plain" title="Signal or screen">
              <div className="tx-stack tx-bt-stack">
                <Select label="Signal" aria-label="Signal" hideLabel className="tx-bt-fill" options={SIGNAL_OPTIONS} value={form.signal} onChange={(id) => onChange({ signal: id })} />
                {signal && (
                  <p className="tx-lab-desc">
                    <span>{firstClause(signal.summary)}</span>
                    <InfoTip label="About this signal">{signal.summary}</InfoTip>
                  </p>
                )}
                {signal && signal.params.length > 0 && (
                  <div className="tx-bt-grid2">
                    {signal.params.map((spec) => (
                      <Field key={spec.key} label={spec.label}>
                        <input
                          className="tx-input"
                          type="number"
                          min={spec.min}
                          max={spec.max}
                          step={spec.integer ? 1 : "any"}
                          value={params[spec.key] ?? spec.default}
                          onChange={(event) => {
                            const value = Number(event.target.value);
                            if (!Number.isFinite(value)) return;
                            onChange({ params: { ...form.params, [form.signal]: { ...params, [spec.key]: value } } });
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                )}
              </div>
            </Section>

            <Section
              variant="plain"
              title="Data"
              meta={long ? <Pill tone="warn">Archive · slower</Pill> : undefined}
              info={
                <>
                  Daily bars from the hub&apos;s archive: one series per company across ticker renames, and each day&apos;s own F&amp;O list, merged and delisted members included.
                  Warm-up comes from the year before, so the first day is ranked too.
                  <br />
                  <br />
                  Longer periods take longer (a screen over 15 years: a minute or more). Before 2012 NIFTY&apos;s regime comes from its equal-weight stand-in; price adjustments
                  are least certain in the oldest years.
                </>
              }
            >
              <div className="tx-stack tx-bt-stack">
                <Select label="Universe" className="tx-bt-fill" options={UNIVERSES.map((u) => ({ value: u.id, label: u.label }))} value={form.universe} onChange={(universe) => onChange({ universe })} />
                <PeriodControls
                  options={PERIODS.map((p) => ({ value: p.id, label: p.label, title: p.title }))}
                  value={form.period}
                  onChange={(id) => onChange({ period: id })}
                  phase={form.phase}
                  onPhase={(id) => onChange({ period: "phase", phase: id })}
                  dates={
                    form.period === "custom" ? (
                      <DateRange
                        from={form.from === null ? "" : toInputDate(form.from)}
                        to={form.to === null ? "" : toInputDate(form.to)}
                        min={toInputDate(ARCHIVE_START)}
                        onFrom={(value) => onChange({ from: Number.isFinite(fromInputDate(value)) ? fromInputDate(value) : null })}
                        onTo={(value) => onChange({ to: Number.isFinite(fromInputDate(value)) ? fromInputDate(value) : null })}
                      />
                    ) : null
                  }
                />
                {track && <PeriodTrackView track={track} />}
              </div>
            </Section>

            <Section variant="plain" title="Measure">
              <div className="tx-stack tx-bt-stack">
                <div className="tx-lab-field">
                  <span className="tx-bt-row-label" id="lab-horizons">
                    Horizons <span className="tx-dim">(sessions)</span>
                  </span>
                  <div className="tx-lab-chips" role="group" aria-labelledby="lab-horizons">
                    {HORIZONS.map((h) => (
                      <Button key={h} size="sm" pressed={form.horizons.includes(h)} className="tx-lab-chip" onClick={() => onChange({ horizons: toggleSorted(form.horizons, h) })}>
                        {h}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="tx-lab-field">
                  <span className="tx-bt-row-label">Buckets</span>
                  <Segmented label="Buckets" size="sm" className="tx-bt-fill" options={BUCKETS} value={form.quantiles} onChange={(quantiles) => onChange({ quantiles })} />
                </div>
                <div className="tx-lab-cost">
                  <Select
                    label="Costs"
                    className="tx-bt-fill"
                    options={(Object.keys(COST_PRESETS) as CostPresetId[]).map((id) => ({ value: id, label: COST_PRESETS[id].label }))}
                    value={form.costPreset}
                    onChange={(costPreset) => onChange({ costPreset })}
                  />
                  <InfoTip label="About these costs">
                    {COST_PRESETS[form.costPreset].note} Each position pays a full round trip per horizon; the spread pays two (long and short).
                  </InfoTip>
                </div>
              </div>
            </Section>
          </RunForm>
        )}
        <div className="tx-bt-main" ref={mainRef}>
          {error && ok && (
            <EmptyState kind="error" compact title="Signal test failed" onRetry={run}>
              <InfoTip label="Run error details">{error}</InfoTip>
            </EmptyState>
          )}
          {ok ? (
            <LabResults data={ok} />
          ) : error ? (
            <EmptyState kind="error" title="Signal test failed" onRetry={form.horizons.length ? run : undefined}>
              <InfoTip label="Run error details">{error}</InfoTip>
            </EmptyState>
          ) : (
            <GhostResults kind="lab">
              {running ? (
                <RunningState title="Testing the signal" elapsed={elapsed} note={elapsed >= 2 && (signal?.usesScan || long) ? "Archive may take a minute" : null} />
              ) : (
                <EmptyState title="Pick a signal → Run" action={formOpen ? undefined : showForm}>
                  Buckets, spread, decay{" "}
                  <InfoTip label="How the Signal Lab works">
                    Each session, the stocks in that day&apos;s F&amp;O list are ranked into buckets by the signal (Q1 lowest, Q5 highest), and each bucket&apos;s forward return
                    over the horizons is measured net of futures costs. The long–short spread (Q5 − Q1) gets a Newey–West t-stat corrected for overlapping returns, split by
                    market regime and into the first 60% / last 40% of the period; decay shows how fast the edge fades and turnover what it costs to hold. Every run is a
                    trial: the deflated Sharpe ratio counts them all.
                  </InfoTip>
                </EmptyState>
              )}
            </GhostResults>
          )}
        </div>
      </div>
    </section>
  );
}
