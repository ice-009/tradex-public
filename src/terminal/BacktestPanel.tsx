"use client";

import "./backtest.css";
import { useEffect, useRef, useState } from "react";
import type { BacktestInfoResponse, BacktestResponse } from "@/contracts/api";
import { api } from "@/client/api";
import { useTerminal } from "./store";
import { BacktestFormView, DEFAULT_FORM, requestFrom, type BacktestForm } from "./BacktestForm";
import { BacktestResults } from "./BacktestResults";
import { Button, EmptyState, InfoTip } from "./kit";
import { GhostResults, RunHeader, RunningState } from "./BacktestForm";

// Strategy backtester: pick screens and account settings, run on the server
// (POST /api/backtest), read the results. The form and the last result live at
// module level so switching dock tabs doesn't lose them. Built on the UI kit
// and the shared run-panel parts (BacktestForm.tsx, #149).

const FORM_KEY = "tradex.backtest.form";

const saved: { form: BacktestForm | null; result: BacktestResponse | null } = { form: null, result: null };

function loadForm(): BacktestForm {
  if (saved.form) return saved.form;
  try {
    const raw = window.localStorage.getItem(FORM_KEY);
    if (raw) return { ...DEFAULT_FORM, ...(JSON.parse(raw) as Partial<BacktestForm>) };
  } catch {
    // Storage blocked or corrupt: defaults.
  }
  return DEFAULT_FORM;
}

export function BacktestPanel() {
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const [form, setForm] = useState<BacktestForm>(DEFAULT_FORM);
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState<BacktestInfoResponse | null>(null);
  const [result, setResult] = useState<BacktestResponse | null>(saved.result);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [formOpen, setFormOpen] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  // Restore the last form after mount (localStorage isn't available during server rendering).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore from browser storage
    setForm(loadForm());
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

  // The stored history; asked again every 10 s while the Market Data Hub is still sending or downloading it.
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = () =>
      api
        .backtestInfo(form.universe, controller.signal)
        .then((next) => {
          setInfo(next);
          if (next.sync?.active) timer = setTimeout(load, 10_000);
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Couldn't read the stored history.");
        });
    void load();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [form.universe, ready]);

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
      .backtest(requestFrom(form, info), controller.signal)
      .then((response) => {
        if (response.status === "error") {
          setError(response.error);
          return;
        }
        saved.result = response;
        setResult(response);
        // When the settings sit above the results (narrow panel), bring the results into view.
        requestAnimationFrame(() => mainRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "The backtest failed.");
      })
      .finally(() => {
        if (abortRef.current === controller) setRunning(false);
      });
  };

  const onChange = (patch: Partial<BacktestForm>) => setForm((current) => ({ ...current, ...patch }));
  const ok = result?.status === "ready" ? result : null;

  const status = running ? `Running · ${elapsed} s` : ok ? `${ok.result.trade.trades} trades · ${ok.result.period.sessions} sessions · ${ok.symbols} stocks` : undefined;
  const showForm = (
    <Button size="sm" onClick={() => setFormOpen(true)}>
      Show settings
    </Button>
  );

  return (
    <section className="tx-scr tx-bt" aria-label="Backtest" style={{ height: maximized ? undefined : `min(${height}px, 42vh)` }}>
      <RunHeader title="Backtest" status={status} formOpen={formOpen} onToggleForm={() => setFormOpen(!formOpen)} maximized={maximized} />
      {running && (
        <div className="tx-scr-progress tx-bt-progress">
          <div />
        </div>
      )}
      <div className={`tx-bt-body ${formOpen ? "" : "is-form-hidden"}`}>
        {formOpen && <BacktestFormView form={form} onChange={onChange} info={info} running={running} onRun={run} />}
        <div className="tx-bt-main" ref={mainRef}>
          {info?.sync?.active && (
            <EmptyState kind="loading" compact title="Reading daily history">{info.covered}/{info.symbols} stocks</EmptyState>
          )}
          {info?.sync?.error && !info.sync.active && (
            <EmptyState kind="error" compact title="Daily history unavailable"><InfoTip label="History error details">{info.sync.error}</InfoTip></EmptyState>
          )}
          {error && ok && (
            <EmptyState kind="error" compact title="Backtest run failed" onRetry={run}>
              <InfoTip label="Run error details">{error}</InfoTip>
            </EmptyState>
          )}
          {ok ? (
            <BacktestResults data={ok} />
          ) : error ? (
            <EmptyState kind="error" title="Backtest failed" onRetry={form.screenIds.length ? run : undefined}>
              <InfoTip label="Run error details">{error}</InfoTip>
            </EmptyState>
          ) : (
            <GhostResults kind="backtest">
              {running ? (
                <RunningState title="Running backtest" elapsed={elapsed} note={elapsed >= 2 ? "First scan · about 15 s" : null} />
              ) : (
                <EmptyState title="Pick strategies → Run" action={formOpen ? undefined : showForm}>
                  One account, real costs{" "}
                  <InfoTip label="How the backtest works">
                    Each screen is replayed over the stored daily history. Its signals trade as one account with your risk per trade, a limit on open positions (best score
                    first), one position per stock, and NSE futures costs. Results are only as good as the history behind them: up to 5 years of daily bars from the Market
                    Data Hub, so the period can span several market phases. Most screens need months of warm-up; the form shows the sessions available.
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
