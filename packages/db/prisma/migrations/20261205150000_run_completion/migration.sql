BEGIN;

CREATE TYPE "ShardOutcome" AS ENUM ('passed', 'failed', 'interrupted');
CREATE TYPE "RunCompletionDomainEvent" AS ENUM ('FAILED', 'RECOVERED');

ALTER TABLE "TestRunShard"
  ADD COLUMN "outcome" "ShardOutcome",
  ADD COLUMN "finishedAt" TIMESTAMP(3),
  ADD COLUMN "completionOrdinal" INTEGER,
  ADD CONSTRAINT "TestRunShard_completion_complete" CHECK (
    ("outcome" IS NULL AND "finishedAt" IS NULL AND "completionOrdinal" IS NULL)
    OR ("outcome" IS NOT NULL AND "finishedAt" IS NOT NULL AND "completionOrdinal" IS NOT NULL AND "completionOrdinal" > 0)
  );

ALTER TABLE "TestRun"
  ADD COLUMN "completionDispatchPending" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "completionDomainEvent" "RunCompletionDomainEvent",
  ADD COLUMN "completionDomainReceivedAt" TIMESTAMP(3);

CREATE INDEX "TestRun_completionDispatchPending_id_idx" ON "TestRun" ("completionDispatchPending", "id");

COMMIT;
