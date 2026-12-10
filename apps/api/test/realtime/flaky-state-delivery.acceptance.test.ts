import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import {
  publishFlakyStateChange,
  receiveFlakyStateChange,
  sweepFlakyStateChanges,
} from "../../src/queues/flaky-state-delivery";
import type { QueueClient } from "../../src/queues/registry";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";

const database = useTestDatabase();
const at = new Date("2026-12-10T00:00:00Z");

it("[SC-FLK-009] retains the failed stream, reuses the event ID and ignores mismatched tenants", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Delivery", slug: "delivery" } });
  const other = await db.organization.create({ data: { name: "Other", slug: "other" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, name: "Tests", filePath: "tests.spec.ts" },
  });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "test",
      title: "Test",
      titlePath: ["Test"],
      lastStatus: "FLAKY",
      lastSeenAt: at,
    },
  });
  const eventId = "01HF7YAT000000000000000001";
  const payload = { eventId, orgId: org.id, projectId: project.id };
  await db.flakyStateChange.create({
    data: {
      id: eventId,
      projectId: project.id,
      testCaseId: testCase.id,
      previousState: "STABLE",
      flakyState: "FLAKY",
      flakyScore: 90,
      occurredAt: at,
    },
  });
  const read = () => db.flakyStateChange.findUniqueOrThrow({ where: { id: eventId } });
  const enqueue = vi.fn<QueueClient["enqueue"]>().mockResolvedValue("job");
  enqueue.mockRejectedValueOnce(new Error("queue offline"));
  await expect(sweepFlakyStateChanges(db, { enqueue })).rejects.toThrow("1 flaky state deliveries");
  expect(enqueue.mock.calls.map(([name]) => name)).toEqual(["test.flaky_realtime", "test.flaky_detected"]);
  expect(await read()).toMatchObject({ realtimePublishedAt: null, domainReceivedAt: null });

  const transport = vi
    .fn<(channel: string, packet: Buffer) => Promise<number>>()
    .mockRejectedValueOnce(new Error("pubsub offline"))
    .mockResolvedValue(1);
  const publisher = createVersionedRealtimePublisher(transport, () => Promise.resolve(3));
  const invalid = { ...payload, orgId: other.id };
  await publishFlakyStateChange(db, publisher, invalid, () => at);
  await receiveFlakyStateChange(db, invalid, at);
  expect(transport).not.toHaveBeenCalled();
  expect(await read()).toMatchObject({ realtimePublishedAt: null, domainReceivedAt: null });

  await expect(publishFlakyStateChange(db, publisher, payload, () => at)).rejects.toThrow("pubsub offline");
  await receiveFlakyStateChange(db, payload, at);
  expect(await read()).toMatchObject({ realtimePublishedAt: null, domainReceivedAt: at });
  enqueue.mockClear();
  await sweepFlakyStateChanges(db, { enqueue });
  expect(enqueue.mock.calls).toEqual([["test.flaky_realtime", payload, { jobId: `test.flaky_realtime_${eventId}` }]]);
  await publishFlakyStateChange(db, publisher, payload, () => at);
  expect(transport.mock.calls[1]).toEqual(transport.mock.calls[0]);
  const later = new Date(at.getTime() + 1000);
  await receiveFlakyStateChange(db, payload, later);
  await publishFlakyStateChange(db, publisher, payload, () => later);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(await read()).toMatchObject({ realtimePublishedAt: at, domainReceivedAt: at });
});
