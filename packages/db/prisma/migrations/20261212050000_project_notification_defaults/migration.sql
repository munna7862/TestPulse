-- Project notification defaults (P07-S03). One row per project per notification type; no row means built-in defaults.
CREATE TABLE "ProjectNotificationDefault" (
  "projectId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "channels" "NotificationChannel"[],
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectNotificationDefault_pkey" PRIMARY KEY ("projectId", "eventType"),
  CONSTRAINT "ProjectNotificationDefault_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE RESTRICT
);
