import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "./client";
import { Prisma, type ResultStatus, type TestCase } from "./generated/prisma/client";
import { withIngestRunTransaction } from "./result-run-locks";
import type { TenantContext } from "./tenant-scope";

type CaseState = Pick<TestCase, "id" | "flakyState" | "flakyScore" | "lastFlakyAt">;
type Assessment = Pick<CaseState, "flakyState" | "flakyScore" | "lastFlakyAt"> & {
  // Omission preserves previously stored evidence for callers that only update classification.
  reasons?: Prisma.InputJsonArray;
  transition?: { id: string; occurredAt: Date };
};
type Context = TenantContext & { projectId: string; runId: string };

interface Observation {
  testCaseId: string;
  branch: string;
  commitSha: string;
  status: ResultStatus;
  retryCount: number;
}

interface Settings {
  window: number;
  transitionThreshold: number;
  trackedBranches: string[];
}

const batchSize = 25;

export async function assessFinalizedRunBatch(
  db: PrismaClient,
  ctx: Context,
  after: string | undefined,
  assess: (row: CaseState, history: readonly Observation[], settings: Settings) => Assessment,
): Promise<string | undefined> {
  return await withIngestRunTransaction(db, ctx, ctx.runId, async (tx, run) => {
    if (!run?.finishedAt || (run.status !== "PASSED" && run.status !== "FAILED")) return undefined;
    const project = await tx.project.findFirstOrThrow({
      where: { id: ctx.projectId },
      select: { defaultBranch: true, trackedBranches: true, flakyWindow: true, flakyThreshold: true },
    });
    const settings = {
      window: Math.max(1, Math.min(100, project.flakyWindow)),
      transitionThreshold: project.flakyThreshold,
      trackedBranches: Array.from(
        new Set(project.trackedBranches.length ? project.trackedBranches : [project.defaultBranch]),
      ).slice(0, 20),
    };
    const cases = await tx.testResult.findMany({
      where: { runId: run.id, ...(after === undefined ? {} : { testCaseId: { gt: after } }) },
      orderBy: { testCaseId: "asc" },
      take: batchSize,
      select: {
        testCase: { select: { id: true, flakyState: true, flakyScore: true, lastFlakyAt: true, flakyReasons: true } },
      },
    });
    const acknowledge = async () => {
      await tx.testRun.updateMany({
        where: { id: run.id, flakyAnalysisPending: true },
        data: { flakyAnalysisPending: false },
      });
    };
    if (!cases.length) {
      await acknowledge();
      return undefined;
    }

    // Keep the union needed by each signal rather than scanning every row in application memory.
    // This fragment is used only under the verified org/project/run ingestion locks.
    const history = Prisma.sql`
      SELECT r."id", r."createdAt", r."testCaseId", r."status", r."retryCount", t."branch", t."commitSha"
      FROM "TestResult" r
      JOIN "TestRun" t ON t."projectId" = r."projectId" AND t."id" = r."runId"
      WHERE r."projectId" = ${ctx.projectId} AND r."testCaseId" = c.id
        AND t."status" IN ('PASSED','FAILED') AND t."finishedAt" IS NOT NULL
    `;
    const latestFirst = Prisma.sql`ORDER BY r."createdAt" DESC, r."id" DESC`;
    const historyRows = await tx.$queryRaw<Observation[]>`
      SELECT h.* FROM jsonb_array_elements_text(${JSON.stringify(cases.map(({ testCase }) => testCase.id))}::jsonb) AS c(id)
      CROSS JOIN LATERAL (
        (${history} ${latestFirst} LIMIT ${settings.window})
        UNION
        (${history} AND t."branch" IN (
          SELECT jsonb_array_elements_text(${JSON.stringify(settings.trackedBranches)}::jsonb)
        ) ${latestFirst} LIMIT 20)
        UNION
        (SELECT b.* FROM jsonb_array_elements_text(${JSON.stringify(settings.trackedBranches)}::jsonb) AS branches(name)
          CROSS JOIN LATERAL (
            ${history} AND t."branch" = branches.name AND r."status" IN ('PASSED','FAILED')
            ${latestFirst} LIMIT ${settings.window}
          ) b)
      ) h
      ORDER BY h."testCaseId", h."createdAt" DESC, h."id" DESC
    `;
    const byCase = new Map<string, Observation[]>();
    for (const observation of historyRows) {
      const group = byCase.get(observation.testCaseId) ?? [];
      group.push(observation);
      byCase.set(observation.testCaseId, group);
    }
    for (const { testCase } of cases) {
      const { transition, flakyState, flakyScore, lastFlakyAt, reasons } = assess(
        testCase,
        byCase.get(testCase.id) ?? [],
        settings,
      );
      if (
        flakyState === testCase.flakyState &&
        flakyScore === testCase.flakyScore &&
        lastFlakyAt?.getTime() === testCase.lastFlakyAt?.getTime() &&
        (reasons === undefined || isDeepStrictEqual(reasons, testCase.flakyReasons))
      )
        continue;
      await tx.testCase.updateMany({
        where: { id: testCase.id },
        data: { flakyState, flakyScore, lastFlakyAt, ...(reasons === undefined ? {} : { flakyReasons: reasons }) },
      });
      if (flakyState !== testCase.flakyState) {
        if (!transition) throw new Error("Missing metadata for a flaky state transition");
        await tx.flakyStateChange.create({
          data: {
            ...transition,
            projectId: ctx.projectId,
            testCaseId: testCase.id,
            previousState: testCase.flakyState,
            flakyState,
            flakyScore,
          },
        });
      }
    }
    if (cases.length === batchSize) return cases.at(-1)?.testCase.id;
    await acknowledge();
    return undefined;
  });
}
