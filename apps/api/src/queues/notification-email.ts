import {
  findNotificationEmail,
  findPendingNotificationEmails,
  isUnsubscribedFromEmail,
  markNotificationEmailHandled,
  notificationEmailCategory,
  type PrismaClient,
} from "@testpulse/db";
import type { NotificationEmailJob } from "@testpulse/shared";
import type { ApiEnv } from "../env";
import { createMailer, type Mailer } from "../lib/mailer";
import { createUnsubscribeToken, unsubscribeSigningSecret } from "../lib/unsubscribe-token";
import type { QueueClient } from "./registry";

/** Only notifications from the last day are emailed, so enabling email never sends a backlog. */
export const NOTIFICATION_EMAIL_WINDOW_MS = 24 * 60 * 60_000;

export interface NotificationEmailDeps {
  mailer: Mailer;
  /** Public web origin for links in the email. */
  appUrl: string;
  unsubscribeSecret: string;
}

/**
 * Notification email is on when it can be delivered and unsubscribed from: Resend plus a signing secret in
 * production, or anywhere outside production (the console mailer prints it).
 */
export function notificationEmailDeps(
  env: ApiEnv,
  mailer: Mailer = createMailer(env),
): NotificationEmailDeps | undefined {
  const unsubscribeSecret = unsubscribeSigningSecret(env);
  if (!unsubscribeSecret || !env.APP_URL) return undefined;
  if (env.NODE_ENV === "production" && env.MAIL_TRANSPORT !== "resend") return undefined;
  return { mailer, appUrl: env.APP_URL, unsubscribeSecret };
}

export async function sweepNotificationEmails(
  db: PrismaClient,
  queue: Pick<QueueClient, "enqueue">,
  now: Date,
): Promise<number> {
  const pending = await findPendingNotificationEmails(db, new Date(now.getTime() - NOTIFICATION_EMAIL_WINDOW_MS));
  for (const job of pending) {
    await queue.enqueue(job.name, job.data, { jobId: `${job.name}_${job.data.notificationId}` });
  }
  return pending.length;
}

const CATEGORY_LABELS = { quarantine: "quarantine updates", mentions: "comment mentions" } as const;

/** In-app links are paths inside the web app; anything else is never turned into an email link. */
function appLink(appUrl: string, linkPath: string): string {
  return linkPath.startsWith("/") && !linkPath.startsWith("//") ? `${appUrl}${linkPath}` : appUrl;
}

export type NotificationEmailOutcome = "sent" | "skipped" | "already-handled" | "missing";

/**
 * Sends one notification's email, or skips it for good when it was read, the recipient left, was deleted or
 * unsubscribed from its category. A failed send throws so the job retries; the provider idempotency key keeps a
 * retry after a lost acknowledgement from delivering twice.
 */
export async function deliverNotificationEmail(
  db: PrismaClient,
  deps: NotificationEmailDeps,
  job: NotificationEmailJob,
  now: Date,
): Promise<NotificationEmailOutcome> {
  const row = await findNotificationEmail(db, job.notificationId, job.orgId);
  if (!row) return "missing";
  if (row.emailHandledAt) return "already-handled";
  const category = notificationEmailCategory(row.type);
  const skip =
    category === null ||
    row.readAt !== null ||
    !row.recipientIsMember ||
    row.user.deletedAt !== null ||
    (await isUnsubscribedFromEmail(db, row.userId, category));
  if (skip || category === null) {
    await markNotificationEmailHandled(db, row.id, now);
    return "skipped";
  }
  const token = createUnsubscribeToken(deps.unsubscribeSecret, row.userId, category);
  await deps.mailer.sendNotificationEmail({
    to: row.user.email,
    name: row.user.name,
    subject: row.title,
    body: row.body,
    actionUrl: appLink(deps.appUrl, row.linkPath),
    unsubscribeUrl: `${deps.appUrl}/unsubscribe?token=${token}`,
    oneClickUnsubscribeUrl: `${deps.appUrl}/api/v1/unsubscribe?token=${token}`,
    categoryLabel: CATEGORY_LABELS[category],
    idempotencyKey: `notification-email/${row.id}`,
  });
  await markNotificationEmailHandled(db, row.id, now);
  return "sent";
}
