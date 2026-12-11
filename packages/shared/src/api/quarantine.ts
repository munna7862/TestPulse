import { z } from "zod";

export const CreateQuarantineBodySchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
  assigneeId: z.uuid().optional(),
});

export type CreateQuarantineBody = z.infer<typeof CreateQuarantineBodySchema>;
