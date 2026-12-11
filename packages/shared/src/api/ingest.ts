import { z } from "zod";
import { RunCountersSchema } from "../events/run";
import { normalizeTestFilePath } from "../fingerprint";
import { apiSuccess } from "./envelope";
import { hasNoNul } from "./orgs";

const DatabaseStringSchema = z
  .string()
  .refine(hasNoNul, "NUL characters are not allowed.")
  .refine((value) => !/[\uD800-\uDFFF]/u.test(value), "Use well-formed Unicode.");

export const ExpectedTestCountSchema = z.int32().nonnegative();

export const StartRunBodySchema = z
  .strictObject({
    externalRunId: DatabaseStringSchema.min(1).max(200),
    branch: DatabaseStringSchema.min(1).max(255),
    commitSha: z.string().regex(/^[0-9a-f]{7,64}$/i),
    ciProvider: z.enum(["github", "gitlab", "jenkins", "circleci", "other", "local"]),
    ciJobUrl: DatabaseStringSchema.max(2048)
      .pipe(z.url({ protocol: /^https?$/ }))
      .optional(),
    environment: DatabaseStringSchema.max(100).optional(),
    shardIndex: z.int32().positive(),
    shardTotal: z.int32().positive(),
    expectedTestCount: ExpectedTestCountSchema.optional(),
    runner: z.strictObject({
      name: z.enum(["playwright", "vitest", "other"]),
      version: DatabaseStringSchema.max(50).optional(),
    }),
    reporterVersion: DatabaseStringSchema.max(50),
    startedAt: z.iso.datetime({ offset: true }),
  })
  .refine((body) => body.shardIndex <= body.shardTotal, {
    path: ["shardIndex"],
    message: "Shard index must not exceed shard total.",
  });

export const StartRunResponseSchema = apiSuccess(
  z.strictObject({
    runId: z.uuid(),
    runNumber: z.int32().positive(),
    created: z.boolean(),
    dashboardUrl: z.url({ protocol: /^https?$/ }),
  }),
);

export type StartRunBody = z.infer<typeof StartRunBodySchema>;

const ResultFilePathSchema = DatabaseStringSchema.min(1)
  .max(1024)
  .transform(normalizeTestFilePath)
  .refine(
    (path) =>
      !path.startsWith("/") &&
      !/^[a-z]:/i.test(path) &&
      path.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    "Use a path relative to the repository root.",
  )
  // Leave room for the project ID and tuple headers in PostgreSQL's suite index.
  .refine((path) => new TextEncoder().encode(path).byteLength <= 2500, "Use a path of at most 2500 UTF-8 bytes.");

export const ReportedResultSchema = z.strictObject({
  filePath: ResultFilePathSchema,
  titlePath: z.array(DatabaseStringSchema.min(1).max(1024)).min(1).max(20),
  runnerProject: DatabaseStringSchema.max(100).optional(),
  status: z.enum(["passed", "failed", "skipped", "flaky"]),
  retryCount: z.int().min(0).max(20),
  durationMs: z.int32().nonnegative(),
  errorMessage: DatabaseStringSchema.max(4096).optional(),
  stackTrace: DatabaseStringSchema.max(32768).optional(),
  tags: z.array(DatabaseStringSchema.max(100)).max(20).optional(),
  startedAt: z.iso.datetime({ offset: true }).optional(),
});

export const IngestRunParamsSchema = z.object({ runId: z.string().min(1).max(100) });
export const INGEST_RESULT_BATCH_BYTES = 5_000_000;

export const ResultsBatchBodySchema = z.strictObject({
  batchId: z.uuid(),
  shardIndex: z.int32().positive(),
  results: z.array(ReportedResultSchema).min(1).max(1000),
});

export const ResultsBatchResponseSchema = apiSuccess(
  z.strictObject({
    accepted: z.int().min(1).max(1000),
    counters: RunCountersSchema,
  }),
);

export type ResultsBatchBody = z.infer<typeof ResultsBatchBodySchema>;

export const CompleteRunBodySchema = z.strictObject({
  shardIndex: z.int32().positive(),
  outcome: z.enum(["passed", "failed", "interrupted"]),
  finishedAt: z.iso.datetime({ offset: true }),
});

export const CompleteRunResponseSchema = apiSuccess(
  z.strictObject({
    runStatus: z.enum(["RUNNING", "PASSED", "FAILED", "CANCELLED"]),
    shardsCompleted: z.int32().positive(),
    shardTotal: z.int32().positive(),
  }),
);

export type CompleteRunBody = z.infer<typeof CompleteRunBodySchema>;
export type CompleteRunResponse = z.infer<typeof CompleteRunResponseSchema>["data"];

export const QuarantinedTestsQuerySchema = z.strictObject({});

export const QuarantinedTestsResponseSchema = z.strictObject({
  identifiers: z.array(z.string()),
  generatedAt: z.iso.datetime(),
});

export const RUN_SUMMARY_LIST_LIMIT = 50;

const RunSummaryTestSchema = z.strictObject({
  title: z.string(),
  filePath: z.string(),
  testCaseUrl: z.url({ protocol: /^https?$/ }),
});

export const RunSummaryResponseSchema = apiSuccess(
  z.strictObject({
    runId: z.uuid(),
    runNumber: z.int32().positive(),
    // Inline because runs.ts imports this module.
    status: z.enum(["RUNNING", "PASSED", "FAILED", "CANCELLED", "TIMED_OUT"]),
    counters: RunCountersSchema,
    durationMs: z.int32().nonnegative().optional(),
    newFailures: z.array(RunSummaryTestSchema).max(RUN_SUMMARY_LIST_LIMIT),
    quarantinedFailures: z.array(RunSummaryTestSchema).max(RUN_SUMMARY_LIST_LIMIT),
    flaky: z.array(RunSummaryTestSchema).max(RUN_SUMMARY_LIST_LIMIT),
    dashboardUrl: z.url({ protocol: /^https?$/ }),
  }),
);

export type RunSummaryTest = z.infer<typeof RunSummaryTestSchema>;
export type RunSummary = z.infer<typeof RunSummaryResponseSchema>["data"];
