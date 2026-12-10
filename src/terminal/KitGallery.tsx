"use client";

import { useState } from "react";
import {
  Button,
  Callout,
  Checks,
  DataTable,
  Disclosure,
  DivergingBar,
  EmptyState,
  Field,
  Glyph,
  IconButton,
  InfoTip,
  PanelHeader,
  Pill,
  PriceRange,
  ProgressRing,
  Section,
  Segmented,
  Select,
  Sparkline,
  SplitBar,
  Stat,
  StatRow,
  TabPanel,
  Tabs,
} from "./kit";
import "./kitGallery.css";

// The UI kit gallery (/kit, #145): every kit component in its variants and
// states, on the live theme. A reference for building a section on the kit,
// and the page e2e/kit.spec.ts checks in both themes. No data, no account.

const TABS = ["Overview", "Rankings", "Evidence"] as const;

export function KitGallery() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [range, setRange] = useState("1D");
  const [sector, setSector] = useState("");
  const [hide, setHide] = useState(false);
  return (
    <main className="kit-gallery">
      <section className="tx-scr kit-panel" aria-label="Kit panel">
        <PanelHeader
          title="Panel"
          subtitle="PanelHeader · Tabs · actions"
          tabs={<Tabs id="kit-tabs" label="Example views" items={TABS.map((value, i) => ({ value, label: value, count: i === 1 ? 24 : null }))} value={tab} onChange={setTab} />}
          actions={
            <>
              <Select label="Instrument" size="sm" options={[{ value: "cash", label: "Cash" }, { value: "futures", label: "Futures" }]} value="cash" onChange={() => {}} />
              <Button size="sm" icon={<Glyph.replay size={14} />}>
                Replay
              </Button>
            </>
          }
        />
        <TabPanel tabsId="kit-tabs" value={tab} className="kit-body">
          <Section title="Buttons" info="One primary action per view. IconButton requires a label.">
            <div className="tx-toolbar">
              <Button variant="primary">Primary</Button>
              <Button>Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button>
              <Button size="sm" icon={<Glyph.bell size={14} />}>
                Small
              </Button>
              <Button size="sm" pressed={hide} onClick={() => setHide(!hide)}>
                Toggle
              </Button>
              <Button size="sm" busy>
                Busy
              </Button>
              <Button size="sm" disabled>
                Disabled
              </Button>
              <IconButton label="Refresh" icon={<Glyph.refresh size={16} />} />
              <IconButton label="Play" variant="secondary" icon={<Glyph.play size={14} />} />
            </div>
          </Section>
          <Section title="Inputs">
            <div className="tx-toolbar">
              <Segmented label="Range" options={["1D", "1W", "1M", "RS"].map((value) => ({ value, label: value }))} value={range} onChange={setRange} />
              <Segmented label="Side" size="sm" options={[{ value: "all", label: "All" }, { value: "up", label: "Highs" }, { value: "down", label: "Lows" }]} value="all" onChange={() => {}} />
              <Select label="Sector" size="sm" options={[{ value: "", label: "All" }, { value: "Banks", label: "Banks" }, { value: "IT", label: "IT" }]} value={sector} onChange={setSector} />
              <Select label="Minimum R:R" shortLabel="Min R:R" options={[0, 1.5, 2].map((n) => ({ value: n, label: n ? `≥ ${n}` : "Any" }))} value={0} onChange={() => {}} />
              <Field label="Your fill ₹">
                <input className="tx-input tx-input-num" type="number" defaultValue="3400" />
              </Field>
            </div>
          </Section>
          <div className="kit-grid">
            <Section title="States" meta={<Pill tone="warn">Unproven</Pill>}>
              <div className="tx-toolbar">
                <Pill>Neutral</Pill>
                <Pill tone="pos" dot>
                  Live
                </Pill>
                <Pill tone="neg">Stopped</Pill>
                <Pill tone="warn">Unproven</Pill>
                <InfoTip label="Why unproven">The research gate has not passed: rows are logged, not called picks.</InfoTip>
                <Pill tone="info">Tested</Pill>
                <Pill tone="accent">TOP #1</Pill>
                <Pill tone="pos" solid>
                  PICK #1
                </Pill>
              </div>
            </Section>
            <Section title="Numbers">
              <StatRow>
                <Stat label="Last" value="3,412.60" change={0.84} changeText="0.84%" />
                <Stat label="Mean" value="−0.39R" tone="neg" />
                <Stat label="Filled" value="128" sub="64% of 200 scored" />
              </StatRow>
            </Section>
            <Section title="Graphics">
              <div className="kit-graphics">
                <DivergingBar value={1.4} max={2} valueText="1.40×" label="Strength 1.40×" />
                <DivergingBar value={-0.8} max={2} valueText="0.80×" label="Strength −0.80×" />
                <Sparkline values={[3, 4, 3.5, 5, 4.6, 6, 6.4]} label="Day path" tone="pos" />
                <ProgressRing value={3} max={5} label="3 of 5 slots used" />
                <SplitBar up={34} down={12} label="Breadth: 34 up, 12 down" />
                <PriceRange stop={923.3} entry={958.05} target={1020} last={971} label="Stop 923.30, entry 958.05, target 1,020, last 971" />
                <PriceRange stop={1657.4} entry={1713.6} target={null} label="Stop 1,657.40, entry 1,713.60, trailing exit" />
              </div>
            </Section>
            <Section title="Checks">
              <Checks
                label="Example checks"
                items={[
                  { label: "Opening range", state: "pass" },
                  { label: "Event risk", state: "hold", detail: "results tomorrow" },
                  { label: "R:R ≥ 1.5", state: "fail", detail: "1.1 to T1" },
                  { label: "OI", state: "unknown" },
                ]}
              />
            </Section>
          </div>
          <Callout kind="info" title="Info">
            Context worth seeing, in a line or two.
          </Callout>
          <Callout kind="warning" title="Warning" action={<Button size="sm">Review</Button>}>
            Read this before acting.
          </Callout>
          <Callout kind="danger" title="Danger">
            Something is wrong.
          </Callout>
          <Section title="Table" tone="pos" meta="3 of 20" actions={<Button size="sm" variant="ghost">Clear</Button>}>
            <DataTable caption="Example table">
              <thead>
                <tr>
                  <th className="is-num">#</th>
                  <th className="is-sticky">Symbol</th>
                  <th className="is-num">Move</th>
                  <th>Strength</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                <tr className="is-group">
                  <th colSpan={5} scope="colgroup">
                    Group heading
                  </th>
                </tr>
                {[
                  ["TESTBANK", 0.021, 1.1],
                  ["TCS", -0.012, -0.6],
                ].map(([symbol, move, strength], i) => (
                  <tr key={symbol as string} className={i === 0 ? "is-clickable is-active" : "is-clickable"}>
                    <td className="is-num">{i + 1}</td>
                    <td className="is-sticky">{symbol}</td>
                    <td className={`is-num tx-tone tone-${(move as number) > 0 ? "pos" : "neg"}`}>{((move as number) * 100).toFixed(2)}%</td>
                    <td>
                      <DivergingBar value={strength as number} max={2} label={`Strength ${strength}`} />
                    </td>
                    <td>
                      <Pill tone="accent">fresh</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            <Disclosure summary="How this works">A Disclosure keeps the long explanation closed by default.</Disclosure>
          </Section>
          <div className="kit-grid kit-empties">
            <EmptyState compact title="Nothing here yet" action={<Button size="sm">Add one</Button>}>
              An icon, a few words, one action.
            </EmptyState>
            <EmptyState compact kind="loading" title="Loading board" />
            <EmptyState compact kind="closed" title="Market closed" action={<Button size="sm" variant="primary">Replay last session</Button>}>
              Next board Mon 16 Nov, 09:15
            </EmptyState>
            <EmptyState compact kind="error" title="Couldn’t load" onRetry={() => {}}>
              The hub did not answer.
            </EmptyState>
            <EmptyState inline title="No open trades">
              Take an idea to track it here.
            </EmptyState>
          </div>
        </TabPanel>
      </section>
    </main>
  );
}
