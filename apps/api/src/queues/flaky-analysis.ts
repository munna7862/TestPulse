import { assessFinalizedRunBatch, type PrismaClient } from "@testpulse/db";
import { scoreFlakiness } from "@testpulse/shared";
import type { JobData } from "./registry";

export async function analyzeCompletedRun(db: PrismaClient, data: JobData<"flaky-analysis">, now: Date) {
  let after: string | undefined;
  do {
    after = await assessFinalizedRunBatch(db, data, after, (testCase, history, settings) => {
      const next = scoreFlakiness(history, settings, { state: testCase.flakyState, score: testCase.flakyScore });
      return {
        flakyState: next.state,
        flakyScore: next.score,
        lastFlakyAt: next.state === "FLAKY" && testCase.flakyState !== "FLAKY" ? now : testCase.lastFlakyAt,
      };
    });
  } while (after !== undefined);
}
