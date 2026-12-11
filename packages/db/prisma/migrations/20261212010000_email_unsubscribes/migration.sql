-- Email unsubscribes (P07-S02). One row per user per notification email category.
CREATE TABLE "EmailUnsubscribe" (
  "userId" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailUnsubscribe_pkey" PRIMARY KEY ("userId", "category"),
  CONSTRAINT "EmailUnsubscribe_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE RESTRICT
);
