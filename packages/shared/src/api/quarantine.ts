import { z } from "zod";
import { apiSuccess } from "./envelope";
import { ProjectIdSchema } from "./projects";

export const CreateQuarantineBodySchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
  assigneeId: z.uuid().optional(),
});

export type CreateQuarantineBody = z.infer<typeof CreateQuarantineBodySchema>;

export const OpenQuarantineResponseSchema = apiSuccess(
  z.strictObject({
    id: z.uuid(),
    projectId: ProjectIdSchema,
    testCaseId: z.uuid(),
    status: z.literal("ACTIVE"),
    reason: z.string().min(1).max(1000),
    assigneeId: z.uuid().nullable(),
    createdById: z.uuid(),
    slaDueAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
  }),
);
