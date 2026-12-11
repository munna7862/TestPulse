import { expect, it } from "vitest";
import { AnnotationBodySchema } from "./annotations";

const recipient = "d59328a6-dcc5-477c-ade7-206c6970dc55";

it("normalizes explicit mention IDs without inferring recipients from literal text", () => {
  expect(AnnotationBodySchema.parse({ body: " @someone " })).toEqual({ body: "@someone" });
  expect(AnnotationBodySchema.parse({ body: "Note", mentionUserIds: [recipient.toUpperCase()] })).toEqual({
    body: "Note",
    mentionUserIds: [recipient],
  });
});

it("bounds mention candidates and rejects duplicates after normalizing UUID casing", () => {
  for (const mentionUserIds of [[recipient, recipient.toUpperCase()], Array.from({ length: 21 }, () => recipient)]) {
    expect(AnnotationBodySchema.safeParse({ body: "Note", mentionUserIds }).success).toBe(false);
  }
  expect(AnnotationBodySchema.parse({ body: "Clear", mentionUserIds: [] }).mentionUserIds).toEqual([]);
});
