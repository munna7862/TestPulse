-- Add the durable mention source without replaying legacy note text.
CREATE UNIQUE INDEX "Annotation_projectId_id_key" ON "Annotation" ("projectId", "id");

CREATE TABLE "AnnotationMentionEvent" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "annotationId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "domainReceivedAt" TIMESTAMP(3),
  CONSTRAINT "AnnotationMentionEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AnnotationMentionEvent_projectId_annotationId_fkey"
    FOREIGN KEY ("projectId", "annotationId") REFERENCES "Annotation" ("projectId", "id")
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "AnnotationMentionEvent_recipientId_fkey"
    FOREIGN KEY ("recipientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "AnnotationMentionEvent_annotationId_recipientId_key"
  ON "AnnotationMentionEvent" ("annotationId", "recipientId");
CREATE INDEX "AnnotationMentionEvent_projectId_annotationId_idx"
  ON "AnnotationMentionEvent" ("projectId", "annotationId");
CREATE INDEX "AnnotationMentionEvent_recipientId_idx"
  ON "AnnotationMentionEvent" ("recipientId");
CREATE INDEX "AnnotationMentionEvent_domainReceivedAt_createdAt_id_idx"
  ON "AnnotationMentionEvent" ("domainReceivedAt", "createdAt", "id");
