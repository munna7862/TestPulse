import { z } from "zod";
import { FlakyStateSchema } from "../events/flaky";
import { FlakyReasonsSchema } from "../flaky/reasons";
import { QuarantineStatusSchema } from "../quarantine/transition";
import { apiSuccess } from "./envelope";
import { StartRunBodySchema } from "./ingest";
import { hasNoNul } from "./orgs";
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

const searchText = z.string().trim().min(1).max(200).refine(hasNoNul);

export const TestCaseListQuerySchema = z.strictObject({
  q: searchText.optional(),
  status: ResultStatusSchema.optional(),
  flakyState: FlakyStateSchema.optional(),
  quarantined: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  label: searchText.optional(),
  suite: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/u)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(25),
  cursor: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/u)
    .optional(),
});
export const TestCaseListCursorSchema = z.strictObject({ id: testCaseId });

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
  flakyState: FlakyStateSchema,
  flakyScore: z.int().min(0).max(100),
  lastFlakyAt: z.iso.datetime().nullable(),
  flakyReasons: FlakyReasonsSchema.nullable().optional(),
  isQuarantined: z.boolean(),
  quarantine: z.strictObject({ id: z.uuid(), status: QuarantineStatusSchema }).nullable().optional(),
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

const TestCaseListItemSchema = TestCaseDetailSchema.omit({
  latestFailure: true,
  quarantine: true,
  lastFlakyAt: true,
  flakyReasons: true,
}).extend({
  suite: TestCaseDetailSchema.shape.suite.extend({ id: z.uuid() }),
});
export const TestCaseListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(TestCaseListItemSchema).max(100),
  meta: z.strictObject({ cursor: z.string().nullable(), limit: z.int().min(1).max(100) }),
});
export const FlakyTestListQuerySchema = TestCaseListQuerySchema.pick({ limit: true, cursor: true });
export const FlakyTestListCursorSchema = TestCaseListCursorSchema.extend({
  flakyScore: TestCaseDetailSchema.shape.flakyScore,
});
export const RankedFlakyStateSchema = FlakyStateSchema.exclude(["STABLE"]);
const FlakyTestListItemSchema = TestCaseListItemSchema.extend({
  flakyState: RankedFlakyStateSchema,
  lastFlakyAt: TestCaseDetailSchema.shape.lastFlakyAt,
});
export const FlakyTestListResponseSchema = TestCaseListResponseSchema.extend({
  data: z.array(FlakyTestListItemSchema).max(100),
});
export type FlakyTestListResponse = z.infer<typeof FlakyTestListResponseSchema>;

export type TestCaseListResponse = z.infer<typeof TestCaseListResponseSchema>;

export const TestCaseDetailResponseSchema = apiSuccess(TestCaseDetailSchema);
export const TestCaseHistoryResponseSchema = apiSuccess(z.array(TestCaseHistoryItemSchema).max(100));
export type TestCaseDetail = z.infer<typeof TestCaseDetailSchema>;
export type TestCaseHistoryItem = z.infer<typeof TestCaseHistoryItemSchema>;
