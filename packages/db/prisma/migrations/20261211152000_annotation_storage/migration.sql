-- Add only project-owned annotation rows; nothing is backfilled.
CREATE TABLE "Annotation" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "testCaseId" TEXT NOT NULL,
  "authorId" TEXT,
  "body" TEXT NOT NULL,
  "mentionedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "editedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Annotation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Annotation_body_length_check" CHECK (char_length("body") BETWEEN 1 AND 5000),
  CONSTRAINT "Annotation_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "Annotation_projectId_testCaseId_fkey"
    FOREIGN KEY ("projectId", "testCaseId") REFERENCES "TestCase" ("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "Annotation_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE RESTRICT
);

CREATE INDEX "Annotation_projectId_testCaseId_createdAt_id_idx"
  ON "Annotation" ("projectId", "testCaseId", "createdAt", "id");

CREATE INDEX "Annotation_authorId_idx" ON "Annotation" ("authorId");
