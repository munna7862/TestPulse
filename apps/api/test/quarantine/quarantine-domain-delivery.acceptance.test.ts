import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import { processors, type ProcessorDeps } from "../../src/queues/processors";
import { prepareDomainEvents } from "./domain-delivery-fixture";

const database = useTestDatabase();
const receivedAt = new Date("2026-12-11T05:45:00Z");

function deps(): ProcessorDeps {
  return { db: database.db, redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() }, now: () => receivedAt };
}

it("[SC-QUA-032] atomically acknowledges only the matching event kind and active tenant", async () => {
  const { db } = database;
  const { scope, wrongProject, wrongOrg, opening, investigation, closing } = await prepareDomainEvents(db, "receipt");
  const read = (id: string) => db.quarantineTransition.findUniqueOrThrow({ where: { id } });
  const runtime = deps();
  const data = { ...scope, eventId: opening.id };
  await processors["quarantine.closed"](data, runtime);
  await processors["quarantine.created"]({ ...data, projectId: wrongProject }, runtime);
  await processors["quarantine.created"]({ ...data, orgId: wrongOrg }, runtime);
  await processors["quarantine.created"]({ ...data, eventId: investigation.id }, runtime);
  expect((await read(opening.id)).domainReceivedAt).toBeNull();
  expect((await read(investigation.id)).domainReceivedAt).toBeNull();

  await Promise.all([processors["quarantine.created"](data, runtime), processors["quarantine.created"](data, runtime)]);
  await processors["quarantine.created"](data, { ...runtime, now: () => new Date(receivedAt.getTime() + 100) });
  expect((await read(opening.id)).domainReceivedAt).toEqual(receivedAt);
  await db.project.update({ where: { id: scope.projectId }, data: { deletedAt: receivedAt } });
  await processors["quarantine.closed"]({ ...scope, eventId: closing.id }, runtime);
  expect((await read(closing.id)).domainReceivedAt).toBeNull();
});

it("[SC-QUA-033] keeps failed enqueue pending and attempts the rest of the batch", async () => {
  const { db } = database;
  const { scope, opening, closing } = await prepareDomainEvents(db, "enqueue-failure");
  const enqueue = vi.fn<NonNullable<ProcessorDeps["queue"]>["enqueue"]>();
  enqueue.mockRejectedValueOnce(new Error("temporary Redis error")).mockResolvedValue("job-id");
  const scoped = (id: string) => ({ ...scope, eventId: id });
  await expect(processors["system.run-completion-sweep"]({}, { ...deps(), queue: { enqueue } })).rejects.toThrow(
    /quarantine lifecycle/,
  );
  expect(enqueue).toHaveBeenCalledWith("quarantine.created", scoped(opening.id), {
    jobId: `quarantine.created_${opening.id}`,
  });
  expect(enqueue).toHaveBeenCalledWith("quarantine.closed", scoped(closing.id), {
    jobId: `quarantine.closed_${closing.id}`,
  });
  await expect(
    db.quarantineTransition.count({ where: { id: { in: [opening.id, closing.id] }, domainReceivedAt: null } }),
  ).resolves.toBe(2);
});
