CREATE TYPE "QuarantineStatus" AS ENUM ('ACTIVE', 'INVESTIGATING', 'RESOLVED', 'DISMISSED');

CREATE TABLE "QuarantineRecord" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "testCaseId" TEXT NOT NULL,
  "status" "QuarantineStatus" NOT NULL DEFAULT 'ACTIVE',
  "reason" TEXT NOT NULL,
  "assigneeId" TEXT,
  "createdById" TEXT NOT NULL,
  "slaDueAt" TIMESTAMP(3) NOT NULL,
  "warnedAt" TIMESTAMP(3),
  "escalatedAt" TIMESTAMP(3),
  "overdueFlaggedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "closingNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QuarantineRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuarantineRecord_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "QuarantineRecord_projectId_testCaseId_fkey"
    FOREIGN KEY ("projectId", "testCaseId") REFERENCES "TestCase" ("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "QuarantineRecord_projectId_id_key" ON "QuarantineRecord" ("projectId", "id");
CREATE INDEX "QuarantineRecord_projectId_status_idx" ON "QuarantineRecord" ("projectId", "status");
CREATE INDEX "QuarantineRecord_status_slaDueAt_idx" ON "QuarantineRecord" ("status", "slaDueAt");
CREATE INDEX "QuarantineRecord_projectId_testCaseId_createdAt_id_idx" ON "QuarantineRecord" ("projectId", "testCaseId", "createdAt", "id");

-- Closed rows remain as history. Concurrent openings of either open state share this constraint.
CREATE UNIQUE INDEX "QuarantineRecord_one_open_per_case" ON "QuarantineRecord" ("projectId", "testCaseId")
  WHERE "status" IN ('ACTIVE', 'INVESTIGATING');

CREATE TABLE "QuarantineTransition" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "quarantineId" TEXT NOT NULL,
  "fromStatus" "QuarantineStatus",
  "toStatus" "QuarantineStatus" NOT NULL,
  "actorUserId" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuarantineTransition_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuarantineTransition_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "QuarantineTransition_projectId_quarantineId_fkey"
    FOREIGN KEY ("projectId", "quarantineId") REFERENCES "QuarantineRecord" ("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE INDEX "QuarantineTransition_projectId_quarantineId_createdAt_id_idx"
  ON "QuarantineTransition" ("projectId", "quarantineId", "createdAt", "id");
