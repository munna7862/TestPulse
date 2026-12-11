import { z } from "zod";

export const FlakyReasonSchema = z.union([
  z.strictObject({ kind: z.enum(["retry-flakes", "same-commit"]), count: z.int().min(1).max(100) }),
  z.strictObject({ kind: z.literal("awaiting-clean-passes"), count: z.int().min(0).max(19) }),
  z.strictObject({ kind: z.literal("transitions"), branch: z.string().min(1).max(255), count: z.int().min(2).max(99) }),
]);

// At most one retry signal, one same-commit signal, twenty tracked branches, and one decay reason.
export const FlakyReasonsSchema = z.array(FlakyReasonSchema).max(23);
export type FlakyReason = z.infer<typeof FlakyReasonSchema>;
