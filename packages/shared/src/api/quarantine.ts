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

export const ChangeQuarantineResponseSchema = apiSuccess(
  QuarantineSummarySchema.extend({
    updatedAt: z.iso.datetime(),
    closedAt: z.iso.datetime().nullable(),
    closingNote: z.string().min(1).max(1000).nullable(),
  }),
);
