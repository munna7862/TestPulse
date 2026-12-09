import { z } from "zod";
import { apiSuccess } from "./envelope";
import { StartRunBodySchema } from "./ingest";
import { ProjectIdSchema, ProjectParamsSchema } from "./projects";
import { ProjectRunResultParamsSchema, ResultStatusSchema } from "./runs";

const testCaseId = z.uuid();
const { runId, resultId } = ProjectRunResultParamsSchema.shape;

export const ProjectTestCaseParamsSchema = ProjectParamsSchema.extend({ testCaseId });

export const TestCaseHistoryQuerySchema = z.strictObject({
  branch: StartRunBodySchema.shape.branch.optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/u)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(20),
});

export const TestCaseDetailSchema = z.strictObject({
  id: testCaseId,
  projectId: ProjectIdSchema,
  title: z.string(),
  titlePath: z.array(z.string()),
  runnerProject: z.string().nullable(),
  suite: z.strictObject({ name: z.string(), filePath: z.string() }),
  tags: z.array(z.string()),
  labels: z.array(z.string()),
  lastStatus: ResultStatusSchema,
  lastSeenAt: z.iso.datetime(),
  flakyState: z.enum(["STABLE", "SUSPECTED", "FLAKY"]),
  flakyScore: z.int().min(0).max(100),
  lastFlakyAt: z.iso.datetime().nullable(),
  isQuarantined: z.boolean(),
  latestFailure: z.strictObject({ runId, resultId }).nullable(),
});

const TestCaseHistoryItemSchema = z.strictObject({
  id: resultId,
  runId,
  runNumber: z.int().positive(),
  branch: z.string(),
  status: ResultStatusSchema,
  retryCount: z.int().nonnegative(),
  durationMs: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
});

export const TestCaseDetailResponseSchema = apiSuccess(TestCaseDetailSchema);
export const TestCaseHistoryResponseSchema = apiSuccess(z.array(TestCaseHistoryItemSchema).max(100));
export type TestCaseDetail = z.infer<typeof TestCaseDetailSchema>;
export type TestCaseHistoryItem = z.infer<typeof TestCaseHistoryItemSchema>;
