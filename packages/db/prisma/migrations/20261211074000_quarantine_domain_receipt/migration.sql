BEGIN;

-- The existing atomic audit insert is the durable source. Queue-worker receipt is independent of that audit.
ALTER TABLE "QuarantineTransition" ADD COLUMN "domainReceivedAt" TIMESTAMP(3);

CREATE INDEX "QuarantineTransition_domainReceivedAt_createdAt_id_idx"
  ON "QuarantineTransition" ("domainReceivedAt", "createdAt", "id");

COMMIT;
