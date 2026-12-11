BEGIN;

-- The SLA markers already on QuarantineRecord are the durable event source. Receipt is tracked per marker.
ALTER TABLE "QuarantineRecord"
  ADD COLUMN "warnedReceivedAt" TIMESTAMP(3),
  ADD COLUMN "escalatedReceivedAt" TIMESTAMP(3),
  ADD COLUMN "overdueReceivedAt" TIMESTAMP(3);

COMMIT;
