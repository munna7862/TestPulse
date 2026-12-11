import { expect, it } from "vitest";
import {
  BulkQuarantineBodySchema,
  BulkQuarantineResponseSchema,
  QuarantineDetailQuerySchema,
  QuarantineListQuerySchema,
} from "./quarantine";

const id = "01950000-0000-7000-8000-000000000abc";

it("canonicalizes UUIDs before validating distinct quarantine IDs", () => {
  const action = { status: "RESOLVED", note: "  Fixed " };
  expect(BulkQuarantineBodySchema.parse({ quarantineIds: [id.toUpperCase()], action })).toEqual({
    quarantineIds: [id],
    action: { status: "RESOLVED", note: "Fixed" },
  });
  expect(BulkQuarantineBodySchema.safeParse({ quarantineIds: [id, id.toUpperCase()], action }).success).toBe(false);
});

it("rejects an empty, oversized, or malformed batch before interpreting a change", () => {
  const action = { assigneeId: null };
  for (const quarantineIds of [[], Array.from({ length: 101 }, () => id), ["not-a-uuid"]]) {
    expect(BulkQuarantineBodySchema.safeParse({ quarantineIds, action }).success).toBe(false);
  }
  expect(BulkQuarantineBodySchema.safeParse({ quarantineIds: [id], action: { status: "ACTIVE" } }).success).toBe(false);
  expect(BulkQuarantineBodySchema.safeParse({ quarantineIds: [id], action, projectId: id }).success).toBe(false);
});

it("validates a mixed response without accepting a false success or an unrecognized item error", () => {
  const unchanged = { id, ok: true, status: "ACTIVE", assigneeId: null, changed: false };
  const uncertain = { id, ok: false, error: { code: "OUTCOME_UNKNOWN", message: "Check before retrying." } };
  const data = [unchanged, uncertain];
  expect(BulkQuarantineResponseSchema.parse({ success: true, data }).data).toEqual(data);
  expect(BulkQuarantineResponseSchema.safeParse({ success: true, data: [{ id, ok: true }] }).success).toBe(false);
  expect(
    BulkQuarantineResponseSchema.safeParse({
      success: true,
      data: [{ ...uncertain, error: { ...uncertain.error, code: "UNKNOWN_CODE" } }],
    }).success,
  ).toBe(false);
});

it("keeps the read query limits and parsed SLA flags independent of the bulk body", () => {
  expect(QuarantineDetailQuerySchema.parse({ cursor: id, limit: "100" })).toEqual({ cursor: id, limit: 100 });
  expect(QuarantineDetailQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
  expect(QuarantineListQuerySchema.parse({ escalated: "true", overdue: "false", limit: "1" })).toEqual({
    escalated: true,
    overdue: false,
    limit: 1,
  });
  expect(QuarantineListQuerySchema.safeParse({ overdue: true }).success).toBe(false);
});
