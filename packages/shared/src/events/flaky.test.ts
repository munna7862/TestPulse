import { expect, it } from "vitest";
import { FlakyStateEventJobSchema, FlakyStateRealtimeEventSchema } from "./flaky";

it("[SC-FLK-009] validates only a lean, project-scoped envelope and a stable job reference", () => {
  const job = {
    eventId: "01HF7YAT000000000000000001",
    orgId: "01950000-0000-7000-8000-000000000010",
    projectId: "01950000-0000-7000-8000-000000000020",
  };
  const event = {
    ...job,
    type: "testcase:flaky-changed",
    version: 1,
    occurredAt: "2026-12-10T00:00:00Z",
    payload: { testCaseId: "01950000-0000-7000-8000-000000000030", flakyState: "FLAKY", flakyScore: 75 },
  };
  expect(FlakyStateEventJobSchema.parse(job)).toEqual(job);
  expect(FlakyStateRealtimeEventSchema.parse(event)).toEqual(event);
  expect(FlakyStateEventJobSchema.safeParse({ ...job, eventId: "unstable" }).success).toBe(false);
  expect(
    FlakyStateRealtimeEventSchema.safeParse({
      ...event,
      payload: { ...event.payload, error: "not event metadata" },
    }).success,
  ).toBe(false);
  expect(
    FlakyStateRealtimeEventSchema.safeParse({
      ...event,
      payload: { ...event.payload, flakyScore: 101 },
    }).success,
  ).toBe(false);
});
