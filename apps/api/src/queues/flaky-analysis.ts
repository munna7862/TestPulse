import { assessFinalizedRunBatch, type PrismaClient } from "@testpulse/db";
import { FlakyReasonsSchema, scoreFlakiness } from "@testpulse/shared";
import { ulid } from "ulid";
import type { JobData } from "./registry";

export async function analyzeCompletedRun(db: PrismaClient, data: JobData<"flaky-analysis">, now: Date) {
  let after: string | undefined;
  do {
    after = await assessFinalizedRunBatch(db, data, after, (testCase, history, settings) => {
      const next = scoreFlakiness(history, settings, { state: testCase.flakyState, score: testCase.flakyScore });
      return {
        flakyState: next.state,
        flakyScore: next.score,
        reasons: FlakyReasonsSchema.parse(next.reasons),
        lastFlakyAt: next.state === "FLAKY" && testCase.flakyState !== "FLAKY" ? now : testCase.lastFlakyAt,
        ...(next.state === testCase.flakyState ? {} : { transition: { id: ulid(now.getTime()), occurredAt: now } }),
      };
    });
  } while (after !== undefined);
}
