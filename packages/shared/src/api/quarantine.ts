import { z } from "zod";
import { QuarantineStatusSchema } from "../quarantine/transition";
import { apiSuccess } from "./envelope";
import { ProjectIdSchema } from "./projects";

export const CreateQuarantineBodySchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
  assigneeId: z.uuid().optional(),
});

export type CreateQuarantineBody = z.infer<typeof CreateQuarantineBodySchema>;

const QuarantineSummarySchema = z.strictObject({
  id: z.uuid(),
  projectId: ProjectIdSchema,
  testCaseId: z.uuid(),
  status: QuarantineStatusSchema,
  reason: z.string().min(1).max(1000),
  assigneeId: z.uuid().nullable(),
  createdById: z.uuid(),
  slaDueAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export const OpenQuarantineResponseSchema = apiSuccess(QuarantineSummarySchema.extend({ status: z.literal("ACTIVE") }));

export const ProjectQuarantineParamsSchema = z.object({ projectId: ProjectIdSchema, quarantineId: z.uuid() });

export const ChangeQuarantineBodySchema = z.union([
  z.strictObject({ assigneeId: z.uuid().nullable() }),
  z.strictObject({
    status: QuarantineStatusSchema.exclude(["ACTIVE"]),
    note: z.string().trim().max(1000).optional(),
    assigneeId: z.uuid().nullable().optional(),
  }),
]);

export const BulkQuarantineBodySchema = z.strictObject({
  quarantineIds: z
    .array(z.uuid().transform((id) => id.toLowerCase()))
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, "Quarantine IDs must be distinct."),
  action: ChangeQuarantineBodySchema,
});

const BulkQuarantineItemSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    id: z.uuid(),
    ok: z.literal(true),
    status: QuarantineStatusSchema,
    assigneeId: z.uuid().nullable(),
    changed: z.boolean(),
  }),
  z.strictObject({
    id: z.uuid(),
    ok: z.literal(false),
    error: z.strictObject({
      code: z.enum(["NOT_FOUND", "FORBIDDEN", "VALIDATION_ERROR", "CONFLICT", "OUTCOME_UNKNOWN"]),
      message: z.string(),
    }),
  }),
]);

export type BulkQuarantineItem = z.infer<typeof BulkQuarantineItemSchema>;
export const BulkQuarantineResponseSchema = apiSuccess(z.array(BulkQuarantineItemSchema).min(1).max(100));

const QuarantineRecordSchema = QuarantineSummarySchema.extend({
  updatedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  closingNote: z.string().min(1).max(1000).nullable(),
});

export const ChangeQuarantineResponseSchema = apiSuccess(QuarantineRecordSchema);

export const QuarantineDetailQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/u)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(20),
});

const QuarantineTransitionItemSchema = z.strictObject({
  id: z.uuid(),
  fromStatus: QuarantineStatusSchema.nullable(),
  toStatus: QuarantineStatusSchema,
  actorUserId: z.uuid().nullable(),
  note: z.string().max(1000).nullable(),
  createdAt: z.iso.datetime(),
});

export const QuarantineDetailResponseSchema = z.strictObject({
  success: z.literal(true),
  data: QuarantineRecordSchema.extend({
    warnedAt: z.iso.datetime().nullable(),
    escalatedAt: z.iso.datetime().nullable(),
    overdueFlaggedAt: z.iso.datetime().nullable(),
    transitions: z.array(QuarantineTransitionItemSchema).max(100),
  }),
  meta: z.strictObject({ cursor: z.uuid().nullable(), limit: z.int().min(1).max(100) }),
});

const QuarantineMarkerFilterSchema = z.enum(["true", "false"]).transform((value) => value === "true");

export const ProjectQuarantineListParamsSchema = z.strictObject({ projectId: ProjectIdSchema });

export const QuarantineListQuerySchema = z.strictObject({
  status: QuarantineStatusSchema.optional(),
  assigneeId: z.union([z.uuid(), z.literal("unassigned")]).optional(),
  overdue: QuarantineMarkerFilterSchema.optional(),
  escalated: QuarantineMarkerFilterSchema.optional(),
  cursor: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/u)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(25),
});

export const QuarantineExportQuerySchema = QuarantineListQuerySchema.omit({ cursor: true, limit: true });
export type QuarantineExportQuery = z.infer<typeof QuarantineExportQuerySchema>;

export type QuarantineListQuery = z.infer<typeof QuarantineListQuerySchema>;

export const QuarantineListItemSchema = z.strictObject({
  id: z.uuid(),
  projectId: ProjectIdSchema,
  testCaseId: z.uuid(),
  testCaseTitle: z.string().max(1024),
  status: QuarantineStatusSchema,
  assigneeId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  slaDueAt: z.iso.datetime(),
  warnedAt: z.iso.datetime().nullable(),
  escalatedAt: z.iso.datetime().nullable(),
  overdueFlaggedAt: z.iso.datetime().nullable(),
});

export const QuarantineListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(QuarantineListItemSchema).max(100),
  meta: z.strictObject({ cursor: z.uuid().nullable(), limit: z.int().min(1).max(100) }),
});

const MetricCountSchema = z.int().min(0);
const MetricRateSchema = z.number().min(0).max(1).nullable();
const MetricDurationSchema = z.int().min(0).nullable();

export const QuarantineMetricsResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.strictObject({
    openCount: MetricCountSchema,
    escalatedOpenCount: MetricCountSchema,
    overdueOpenCount: MetricCountSchema,
    resolvedCount: MetricCountSchema,
    dismissedCount: MetricCountSchema,
    mttrMs: MetricDurationSchema,
    meanTimeToDismissMs: MetricDurationSchema,
    resolutionRate: MetricRateSchema,
    resolvedWithinSlaRate: MetricRateSchema,
  }),
});
export type QuarantineMetricsResponse = z.infer<typeof QuarantineMetricsResponseSchema>;
