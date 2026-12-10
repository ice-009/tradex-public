"use client";

import type { Plan } from "@/core/plan/builder";
import { Disclosure } from "./kit";
import { ExposureSection } from "./Exposure";
import { PlanLedger } from "./PlanLedger";
import { PlanGrades } from "./PlanGrades";
import type { PlanRisk } from "./usePlan";

// "Record & risk" (#147): the Plan tab's secondary views in one disclosure at
// its foot, closed by default: the exposure of your open trades and the plan
// (with the crash test), the sealed-plan chain with Verify and Export, and the
// graded live record. Each is a kit Section with its explanation behind an ⓘ.

export function PlanRecord({ plan, risk }: { plan: Plan | null; risk: PlanRisk }) {
  return (
    <Disclosure
      className="tx-plan-record"
      summary={
        <span className="tx-plan-record-summary">
          Record &amp; risk
          <span className="tx-plan-quiet">Exposure · Sealed plan · Graded</span>
        </span>
      }
    >
      <div className="tx-plan-record-grid">
        <ExposureSection plan={plan} risk={risk} />
        <PlanLedger />
        <PlanGrades />
      </div>
    </Disclosure>
  );
}
