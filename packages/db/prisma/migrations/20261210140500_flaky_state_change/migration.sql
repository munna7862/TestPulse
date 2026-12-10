BEGIN;

CREATE TABLE "FlakyStateChange" (
  "id" VARCHAR(26) NOT NULL,
  "projectId" TEXT NOT NULL,
  "testCaseId" TEXT NOT NULL,
  "previousState" "FlakyState" NOT NULL,
  "flakyState" "FlakyState" NOT NULL,
  "flakyScore" INTEGER NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "realtimePublishedAt" TIMESTAMP(3),
  "domainReceivedAt" TIMESTAMP(3),
  CONSTRAINT "FlakyStateChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FlakyStateChange_real_transition" CHECK ("previousState" <> "flakyState"),
  CONSTRAINT "FlakyStateChange_score_range" CHECK ("flakyScore" BETWEEN 0 AND 100),
  CONSTRAINT "FlakyStateChange_ulid" CHECK ("id" ~ '^[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT "FlakyStateChange_projectId_fkey" FOREIGN KEY ("projectId")
    REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "FlakyStateChange_projectId_testCaseId_fkey" FOREIGN KEY ("projectId", "testCaseId")
    REFERENCES "TestCase" ("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE INDEX "FlakyStateChange_projectId_testCaseId_idx"
  ON "FlakyStateChange" ("projectId", "testCaseId");
CREATE INDEX "FlakyStateChange_realtimePublishedAt_occurredAt_id_idx"
  ON "FlakyStateChange" ("realtimePublishedAt", "occurredAt", "id");
CREATE INDEX "FlakyStateChange_domainReceivedAt_occurredAt_id_idx"
  ON "FlakyStateChange" ("domainReceivedAt", "occurredAt", "id");

COMMIT;
