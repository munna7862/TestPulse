import { z } from "zod";
import { apiSuccess } from "./envelope";
import { hasNoNul } from "./orgs";

export const MAX_LABEL_LENGTH = 50;
export const MAX_LABELS_PER_TEST_CASE = 20;
/** The most labels the autocomplete returns. */
export const MAX_LABEL_SUGGESTIONS = 50;

/** A user-applied label: trimmed, 1–50 characters, no control characters. */
export const LabelSchema = z
  .string()
  .trim()
  .min(1, "Labels can't be empty")
  .max(MAX_LABEL_LENGTH, `Labels can have at most ${MAX_LABEL_LENGTH} characters`)
  .refine(hasNoNul)
  .refine((value) => !/\p{Cc}/u.test(value), { message: "Labels can't contain control characters" });

/** Replaces the test case's labels. Repeats are dropped, keeping the first spelling and the given order. */
export const SetTestCaseLabelsBodySchema = z.strictObject({
  labels: z
    .array(LabelSchema)
    .max(MAX_LABELS_PER_TEST_CASE, `A test case can have at most ${MAX_LABELS_PER_TEST_CASE} labels`)
    .transform((labels) => [...new Set(labels)]),
});
export type SetTestCaseLabelsBody = z.infer<typeof SetTestCaseLabelsBodySchema>;

export const TestCaseLabelsResponseSchema = apiSuccess(z.strictObject({ labels: z.array(z.string()) }));

export const ProjectLabelsQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(MAX_LABEL_LENGTH).refine(hasNoNul).optional(),
});
export const ProjectLabelsResponseSchema = apiSuccess(z.array(z.string()).max(MAX_LABEL_SUGGESTIONS));
