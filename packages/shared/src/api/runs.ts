import { z } from "zod";
import { FlakyStateSchema } from "../events/flaky";
import { RunCountersSchema } from "../events/run";
import { apiSuccess } from "./envelope";
import { StartRunBodySchema } from "./ingest";
import { hasNoNul } from "./orgs";
import { ProjectIdSchema, ProjectParamsSchema } from "./projects";

export const RunStatusSchema = z.enum(["RUNNING", "PASSED", "FAILED", "CANCELLED", "TIMED_OUT"]);
const isoTime = z.iso.datetime({ offset: true }).refine((value) => !/\.\d{4}/u.test(value), {
  message: "Use no more than three fractional second digits.",
});
const nonnegative = z.int().nonnegative();
const runId = z.string().min(1).max(100).refine(hasNoNul);
const pageLimit = z
  .string()
  .regex(/^[1-9]\d{0,2}$/u)
  .transform(Number)
  .pipe(z.int().max(100))
  .default(25);
const pageCursor = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9_-]+$/u)
  .optional();
const pageMeta = z.strictObject({ cursor: z.string().nullable(), limit: z.int().min(1).max(100) });

export const ProjectRunListQuerySchema = z
  .strictObject({
    status: RunStatusSchema.optional(),
    branch: StartRunBodySchema.shape.branch.optional(),
    from: isoTime.optional(),
    to: isoTime.optional(),
    limit: pageLimit,
    cursor: pageCursor,
  })
  .refine(({ from, to }) => !from || !to || Date.parse(from) <= Date.parse(to), {
    path: ["to"],
    message: "The end date must be at or after the start date.",
  });

export const ProjectRunListCursorSchema = z.strictObject({ createdAt: z.iso.datetime(), id: runId });

export const ProjectRunListItemSchema = z.strictObject({
  id: runId,
  projectId: ProjectIdSchema,
  runNumber: z.int().positive(),
  branch: z.string(),
  commitSha: z.string(),
  status: RunStatusSchema,
  ciProvider: z.string(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  lastActivityAt: z.iso.datetime(),
  durationMs: nonnegative.nullable(),
  expectedTestCount: nonnegative.nullable(),
  shardTotal: z.int().positive(),
  shardsCompleted: nonnegative,
  counters: RunCountersSchema,
});

export const ProjectRunListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(ProjectRunListItemSchema),
  meta: pageMeta,
});

export type ProjectRunListResponse = z.infer<typeof ProjectRunListResponseSchema>;

export const ProjectRunParamsSchema = ProjectParamsSchema.extend({ runId });
export const ProjectRunResultParamsSchema = ProjectRunParamsSchema.extend({ resultId: runId });
export const ProjectRunResponseSchema = apiSuccess(ProjectRunListItemSchema);
export const ProjectRunLookupQuerySchema = z.strictObject({
  runNumber: z
    .string()
    .regex(/^[1-9]\d{0,9}$/u)
    .transform(Number)
    .pipe(z.int32().positive())
    .optional(),
});

export const ResultStatusSchema = z.enum(["FAILED", "PASSED", "SKIPPED", "FLAKY"]);
export const RunResultListQuerySchema = z.strictObject({
  status: ResultStatusSchema.optional(),
  limit: pageLimit,
  cursor: pageCursor,
});
export const RunResultCursorSchema = ProjectRunListCursorSchema.extend({ group: z.enum(["failed", "other"]) });

const runResultListItem = z.strictObject({
  id: runId,
  runId,
  testCaseId: runId,
  status: ResultStatusSchema,
  title: z.string(),
  titlePath: z.array(z.string()),
  filePath: z.string(),
  runnerProject: z.string().nullable(),
  isQuarantined: z.boolean(),
  // Current case classification, not the historical execution outcome. Older API responses omit it.
  flakyState: FlakyStateSchema.optional(),
  retryCount: nonnegative,
  durationMs: nonnegative,
  shardIndex: z.int().positive(),
  createdAt: z.iso.datetime(),
});

export const RunResultListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(runResultListItem),
  meta: pageMeta,
});
export const RunResultResponseSchema = apiSuccess(
  runResultListItem.extend({ errorMessage: z.string().nullable(), stackTrace: z.string().nullable() }),
);
export type RunResultListQuery = z.infer<typeof RunResultListQuerySchema>;
