import { describe, expect, it } from "vitest";
import { DRIFT_H, MIN_JUDGED_DAYS, cusumStep, demotions, driftReport, firstAlarm } from "./drift";
import type { EvidenceBucket, ScreenEvidence } from "./evidence";
import type { GradedIdea, IdeaGrade } from "./grade";

// Drift detection on synthetic live records: long ones with and without a
// change, the false-alarm rate on records with none, tiny samples, recovery,
// and no look-ahead.

const DAY = 86_400_000;
const D0 = Date.UTC(2026, 0, 1);
const SCREEN = "swing-ema-pullback";

/** mulberry32: seeded, so every run draws the same records. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gaussian = (rand: () => number) => Math.sqrt(-2 * Math.log(rand() || 1e-12)) * Math.cos(2 * Math.PI * rand());

/** A stop/target-shaped trade: −1.05R 45%, +1.95R 30%, else a time exit around +0.2R. Mean ≈ 0.16, sd ≈ 1.32. */
const shaped = (rand: () => number) => {
  const u = rand();
  return u < 0.45 ? -1.05 : u < 0.75 ? 1.95 : 0.2 + 0.6 * gaussian(rand);
};
const SHAPED_MEAN = 0.45 * -1.05 + 0.3 * 1.95 + 0.25 * 0.2;
const SHAPED_SD = Math.sqrt(0.45 * 1.05 ** 2 + 0.3 * 1.95 ** 2 + 0.25 * (0.2 ** 2 + 0.36) - SHAPED_MEAN ** 2);

const bucket = (mean: number, sd: number, dayCorr = 0): EvidenceBucket => ({
  n: 800,
  days: 400,
  mean,
  t: 4,
  first: { n: 480, mean },
  last: { n: 320, mean },
  splitDate: 0,
  recent: { n: 100, mean },
  costR: 0.05,
  sd,
  dayCorr,
  score: null,
  eligible: true,
});
const evidenceOf = (mean: number, sd: number, dayCorr = 0): Record<string, ScreenEvidence> => {
  const b = bucket(mean, sd, dayCorr);
  return { [SCREEN]: { screenId: SCREEN, all: b, up: b, down: b, verdict: "any" } };
};

const closed = (netR: number, exitDay: number): IdeaGrade => ({ status: "closed", entryPrice: 100, entryDay: exitDay, exitPrice: 100, exitDay, exit: "time", sessions: 1, grossR: netR, netR, costR: 0, slippageR: 0, mark: null, markR: null, text: "" });

let seq = 0;
const graded = (signalIndex: number, netR: number | null, patch: Partial<GradedIdea> = {}): GradedIdea => ({
  seq: (seq += 1),
  day: D0 + signalIndex * DAY,
  kind: "close",
  role: "plan",
  counted: true,
  rank: 1,
  symbol: `S${seq}`,
  screenId: SCREEN,
  state: "up",
  entryKind: "close",
  plannedEntry: 100,
  stop: 95,
  target: null,
  exitRule: "time",
  hold: 1,
  expectedR: 0.2,
  lot: 100,
  book: null,
  grade: netR === null ? { ...closed(0, D0), status: "open", exitDay: null, netR: null, grossR: null, costR: null } : closed(netR, D0 + (signalIndex + 1) * DAY),
  ...patch,
});

/** `days` signal days of 1–3 trades each, drawn by `draw(dayIndex)`. */
function record(days: number, draw: (dayIndex: number, rand: () => number) => number, seed = 1): GradedIdea[] {
  const rand = random(seed);
  const out: GradedIdea[] = [];
  for (let i = 0; i < days; i += 1) {
    const m = 1 + Math.floor(rand() * 3);
    for (let j = 0; j < m; j += 1) out.push(graded(i, draw(i, rand)));
  }
  return out;
}

const FAR = D0 + 10_000 * DAY;

describe("drift: small samples", () => {
  it("says nothing on no trades, and 'still open' while trades are open", () => {
    expect(driftReport([], evidenceOf(0.2, 1.3), FAR)).toEqual({});
    const report = driftReport([graded(0, null), graded(0, null)], evidenceOf(0.2, 1.3), FAR);
    expect(report[SCREEN]).toMatchObject({ verdict: "no-trades", trades: 0, waiting: 2 });
    expect(report[SCREEN].reason).toMatch(/still open/);
  });

  it("doesn't demote on a few bad days: too few to judge", () => {
    const ideas = [0, 1, 2, 3, 4, 5].map((i) => graded(i, -1.05));
    const entry = driftReport(ideas, evidenceOf(0.2, 1.3), FAR)[SCREEN];
    expect(entry.verdict).toBe("too-few");
    expect(entry.days).toBe(6);
    expect(entry.statistic).toBeLessThan(DRIFT_H);
    expect(entry.reason).toMatch(/not enough live trades to judge/);
    expect(demotions({ [SCREEN]: entry })).toEqual({});
  });

  it("needs a reference: no spread in the evidence means no verdict", () => {
    const old = evidenceOf(0.2, 1.3);
    delete old[SCREEN].up.sd;
    expect(driftReport([graded(0, -1)], old, FAR)[SCREEN].verdict).toBe("no-reference");
  });
});

describe("drift: long synthetic records", () => {
  it("keeps a setup whose live record is drawn from its backtest (500 days)", () => {
    const ideas = record(500, (_, rand) => shaped(rand), 7);
    const entry = driftReport(ideas, evidenceOf(SHAPED_MEAN, SHAPED_SD), FAR)[SCREEN];
    expect(entry.days).toBe(500);
    expect(entry.verdict === "in-range" || entry.verdict === "watch").toBe(true);
    expect(entry.demotedOn).toBeNull();
  });

  it("demotes a setup whose edge turns negative, soon after the change and not before", () => {
    // From day 150 on, every trade is 1R worse (≈ 0.75 σ): a broken setup.
    const ideas = record(400, (i, rand) => shaped(rand) - (i >= 150 ? 1 : 0), 11);
    const entry = driftReport(ideas, evidenceOf(SHAPED_MEAN, SHAPED_SD), FAR)[SCREEN];
    expect(entry.verdict).toBe("demoted");
    const at = (entry.demotedOn! - D0) / DAY;
    expect(at).toBeGreaterThan(150);
    expect(at).toBeLessThan(150 + 60);
    expect(entry.run!.meanR).toBeLessThan(0);
    expect(entry.reason).toMatch(/^Demoted on .*averaged −\d\.\d\dR against \+0\.\d\dR expected/);
    expect(Object.keys(demotions({ [SCREEN]: entry }))).toEqual([SCREEN]);
  });

  it("brings a demoted setup back once its held-back ideas look like the backtest again", () => {
    const ideas = record(500, (i, rand) => shaped(rand) - (i >= 100 && i < 180 ? 1.2 : 0), 3).map((idea) => (idea.day >= D0 + 180 * DAY ? { ...idea, role: "held-back" as const } : idea));
    const entry = driftReport(ideas, evidenceOf(SHAPED_MEAN, SHAPED_SD), FAR)[SCREEN];
    expect(entry.path.some((step) => step.event === "demoted")).toBe(true);
    expect(entry.reinstatedOn).not.toBeNull();
    expect(entry.verdict).not.toBe("demoted");
    expect(entry.reason).toMatch(/Reinstated on/);
  });

  it("standardizes busy days by the same-day correlation the evidence measured", () => {
    // Three trades a day that move together: the day's mean is barely less noisy than one trade.
    const ideas = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i) => [graded(i, -1), graded(i, -1), graded(i, -1)]);
    // Counted as independent, ten such days look like 30 losing trades and demote it; counted as one move a day, they are ten bad days.
    expect(driftReport(ideas, evidenceOf(0.2, 1.3, 0), FAR)[SCREEN].verdict).toBe("demoted");
    expect(driftReport(ideas, evidenceOf(0.2, 1.3, 0.8), FAR)[SCREEN].verdict).not.toBe("demoted");
  });
});

describe("drift: false alarms on records with no drift", () => {
  const RUNS = 1000;
  const DAYS = 250;
  const rate = (draw: () => number) => {
    let alarms = 0;
    for (let run = 0; run < RUNS; run += 1) if (firstAlarm(Array.from({ length: DAYS }, draw)) !== null) alarms += 1;
    return alarms / RUNS;
  };

  it("wrongly demotes under 5% of unchanged setups within 250 judged days (Gaussian days)", () => {
    const rand = random(42);
    // Expected ~3.4% (calibration in drift.ts); 1,000 runs give ±0.6%.
    expect(rate(() => gaussian(rand))).toBeLessThan(0.05);
  });

  it("and with stop/target-shaped trades, through the full report", () => {
    let alarms = 0;
    // ~3% expected (2.5% in a 20,000-run simulation of the same days); 1,000 runs give ±0.5%.
    const runs = 1000;
    for (let run = 0; run < runs; run += 1) {
      const entry = driftReport(record(DAYS, (_, rand) => shaped(rand), 1000 + run), evidenceOf(SHAPED_MEAN, SHAPED_SD), FAR)[SCREEN];
      if (entry.path.some((step) => step.event === "demoted")) alarms += 1;
    }
    expect(alarms / runs).toBeLessThan(0.05);
  });

  it("catches a fall of half a day's standard deviation in ~40 judged days, and a full one in ~16", () => {
    const rand = random(5);
    const median = (shift: number) => {
      const delays: number[] = [];
      for (let run = 0; run < 401; run += 1) delays.push(firstAlarm(Array.from({ length: 2000 }, () => gaussian(rand) - shift)) ?? Infinity);
      return delays.sort((a, b) => a - b)[200];
    };
    const half = median(0.5);
    expect(half).toBeGreaterThan(30);
    expect(half).toBeLessThan(50);
    const full = median(1);
    expect(full).toBeGreaterThan(12);
    expect(full).toBeLessThan(21);
  });

  it("clips one extreme day so it can't decide alone", () => {
    expect(cusumStep(0, -50, "active")).toBeCloseTo(3 - 0.25, 12);
    expect(firstAlarm([-50, -50, -50, -50])).toBeNull();
    expect(MIN_JUDGED_DAYS).toBeGreaterThan(4);
  });
});

describe("drift: no look-ahead", () => {
  it("uses only observations completed before the plan's day: a later collapse changes nothing earlier", () => {
    const base = record(120, (_, rand) => shaped(rand), 21);
    const cut = D0 + 100 * DAY;
    const crash = [...base, ...record(60, () => -3, 22).map((idea) => ({ ...idea, day: idea.day + 101 * DAY, grade: { ...idea.grade, exitDay: idea.grade.exitDay! + 101 * DAY } }))];
    const before = driftReport(base, evidenceOf(SHAPED_MEAN, SHAPED_SD), cut);
    const after = driftReport(crash, evidenceOf(SHAPED_MEAN, SHAPED_SD), cut);
    expect(after).toEqual(before);
    expect(Math.max(...before[SCREEN].path.map((step) => step.doneDay))).toBeLessThan(cut);
    // With the collapse in view, it is demoted.
    expect(driftReport(crash, evidenceOf(SHAPED_MEAN, SHAPED_SD), FAR)[SCREEN].verdict).toBe("demoted");
  });
});
