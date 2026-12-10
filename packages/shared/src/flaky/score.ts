import type { z } from "zod";
import type { ResultStatusSchema } from "../api/runs";
import type { TestCaseDetail } from "../api/test-cases";

type FlakyState = TestCaseDetail["flakyState"];
type RecordedState = { state: FlakyState; score: number };
type DecisiveStatus = "PASSED" | "FAILED";

export interface FlakyObservation {
  readonly status: z.infer<typeof ResultStatusSchema>;
  readonly commitSha: string;
  readonly branch: string;
  readonly retryCount: number;
}

export interface FlakyScoringSettings {
  readonly window: number;
  readonly transitionThreshold: number;
  readonly trackedBranches: readonly string[];
}

export type FlakyReason =
  | { kind: "retry-flakes" | "same-commit" | "awaiting-clean-passes"; count: number }
  | { kind: "transitions"; branch: string; count: number };

export type FlakyAssessment = RecordedState & { reasons: FlakyReason[] };

const stable = (): FlakyAssessment => ({ state: "STABLE", score: 0, reasons: [] });
const rank = { STABLE: 0, SUSPECTED: 1, FLAKY: 2 } as const;
const decayPasses = 20;

function isDecisive(status: FlakyObservation["status"]): status is DecisiveStatus {
  return status === "PASSED" || status === "FAILED";
}

/** Observations are finalized runs for one case, newest first, with a stable tie-break from the caller. */
export function scoreFlakiness(
  history: readonly FlakyObservation[],
  settings: FlakyScoringSettings,
  previous: Readonly<RecordedState> = stable(),
): FlakyAssessment {
  const tracked = new Set(settings.trackedBranches);
  let cleanPasses = 0;
  for (const row of history) {
    if (!tracked.has(row.branch)) continue;
    if (row.status !== "PASSED" || row.retryCount !== 0) break;
    if (++cleanPasses === decayPasses) return stable();
  }

  const reasons: FlakyReason[] = [];
  let assessment: RecordedState = stable();
  function signal(state: Exclude<FlakyState, "STABLE">, score: number, reason: FlakyReason): void {
    reasons.push(reason);
    if (rank[state] > rank[assessment.state] || (state === assessment.state && score > assessment.score)) {
      assessment = { state, score };
    }
  }

  let retryFlakes = 0;
  const commits = new Map<string, DecisiveStatus>();
  const disagreements = new Set<string>();
  for (const { status, commitSha } of history.slice(0, settings.window)) {
    if (status === "FLAKY") retryFlakes++;
    if (!isDecisive(status)) continue;
    const key = commitSha.toLowerCase();
    const seen = commits.get(key);
    if (seen === undefined) commits.set(key, status);
    else if (seen !== status) disagreements.add(key);
  }
  if (retryFlakes === 1) signal("SUSPECTED", 35, { kind: "retry-flakes", count: retryFlakes });
  if (retryFlakes >= 2) {
    signal("FLAKY", Math.min(100, 75 + (retryFlakes - 2) * 5), { kind: "retry-flakes", count: retryFlakes });
  }
  if (disagreements.size) {
    signal("FLAKY", Math.min(100, 90 + (disagreements.size - 1) * 5), {
      kind: "same-commit",
      count: disagreements.size,
    });
  }

  const branches = new Map<string, { samples: number; transitions: number; last?: DecisiveStatus }>();
  for (const { branch, status } of history) {
    if (!tracked.has(branch) || !isDecisive(status)) continue;
    const evidence = branches.get(branch) ?? { samples: 0, transitions: 0 };
    if (evidence.samples >= settings.window) continue;
    if (evidence.last !== undefined && evidence.last !== status) evidence.transitions++;
    evidence.samples++;
    evidence.last = status;
    branches.set(branch, evidence);
  }
  for (const [branch, { samples, transitions }] of branches) {
    if (samples < 5) continue;
    const reason = { kind: "transitions", branch, count: transitions } as const;
    if (transitions >= 5) signal("FLAKY", Math.min(100, 70 + (transitions - 5) * 5), reason);
    else if (transitions >= Math.max(2, settings.transitionThreshold)) {
      signal("SUSPECTED", 35 + (transitions - 3) * 5, reason);
    }
  }

  if (rank[previous.state] > rank[assessment.state]) {
    reasons.push({ kind: "awaiting-clean-passes", count: cleanPasses });
    return { ...previous, reasons };
  }
  return { ...assessment, reasons };
}
