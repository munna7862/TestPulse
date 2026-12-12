import {
  findDueNotificationDigests,
  findNotificationDigest,
  findNotificationEmail,
  findPendingNotificationEmails,
  isUnsubscribedFromEmail,
  markNotificationEmailHandled,
  markNotificationEmailsHandled,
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

const CATEGORY_LABELS = {
  quarantine: "quarantine updates",
  mentions: "comment mentions",
  runs: "failed run digests",
} as const;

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

/** A recipient gets at most one digest email per interval (P07-S03 task 4). */
export const NOTIFICATION_DIGEST_INTERVAL_MS = 60 * 60_000;

export type NotificationDigestOutcome = "sent" | "skipped" | "missing";

interface DigestRow {
  title: string;
  body: string;
  project: { name: string } | null;
}

/** Subject and body for a digest of more than one notification: counts per project, then the latest one. */
function digestText(rows: readonly DigestRow[]): { subject: string; body: string } {
  const perProject = new Map<string, number>();
  for (const row of rows) {
    const name = row.project?.name ?? "your organization";
    perProject.set(name, (perProject.get(name) ?? 0) + 1);
  }
  const where =
    perProject.size === 1
      ? [...perProject.keys()].join("")
      : [...perProject].map(([name, count]) => `${name} (${count})`).join(", ");
  const latest = rows[rows.length - 1];
  return {
    subject: `${rows.length} test runs failed`,
    body: `${rows.length} test runs failed in ${where}. The latest: ${latest?.body ?? ""}`,
  };
}

/**
 * Sends one recipient's digest: every unhandled digest notification of theirs in that organization in one email, or
 * skips them for good when they were read, the recipient left, was deleted or unsubscribed from failed run digests.
 * A failed send throws and leaves them pending for the next sweep; the provider idempotency key, taken from the first
 * and last notification in it, keeps a retry after a lost acknowledgement from delivering twice.
 */
export async function deliverNotificationDigest(
  db: PrismaClient,
  deps: NotificationEmailDeps,
  scope: { orgId: string; userId: string },
  now: Date,
): Promise<NotificationDigestOutcome> {
  const digest = await findNotificationDigest(db, scope, new Date(now.getTime() - NOTIFICATION_EMAIL_WINDOW_MS), now);
  if (!digest?.rows.length) return "missing";
  const { user, rows } = digest;
  const unread = rows.filter((row) => row.readAt === null);
  const allIds = rows.map((row) => row.id);
  const skip =
    !unread.length ||
    !digest.recipientIsMember ||
    user.deletedAt !== null ||
    (await isUnsubscribedFromEmail(db, scope.userId, "runs"));
  const [oldest] = unread;
  const latest = unread[unread.length - 1];
  if (skip || !oldest || !latest) {
    await markNotificationEmailsHandled(db, allIds, now);
    return "skipped";
  }
  const { subject, body } = unread.length === 1 ? { subject: oldest.title, body: oldest.body } : digestText(unread);
  const token = createUnsubscribeToken(deps.unsubscribeSecret, scope.userId, "runs");
  await deps.mailer.sendNotificationEmail({
    to: user.email,
    name: user.name,
    subject,
    body,
    actionUrl: appLink(deps.appUrl, latest.linkPath),
    unsubscribeUrl: `${deps.appUrl}/unsubscribe?token=${token}`,
    oneClickUnsubscribeUrl: `${deps.appUrl}/api/v1/unsubscribe?token=${token}`,
    categoryLabel: CATEGORY_LABELS.runs,
    // Same first and last notification means the same digest, so only a lost acknowledgement is deduplicated.
    idempotencyKey: `notification-digest/${oldest.id}/${latest.id}`,
  });
  await markNotificationEmailsHandled(db, allIds, now);
  return "sent";
}

/**
 * Hourly digests, checked on every sweep: a recipient is due once their oldest pending digest notification is an
 * interval old. Each recipient is tried on its own; when any send fails, the rest still go and the error is rethrown
 * afterwards so the failure is visible, with the failed digest left pending for the next sweep.
 */
export async function sendNotificationDigests(
  db: PrismaClient,
  deps: NotificationEmailDeps,
  now: Date,
): Promise<Record<NotificationDigestOutcome, number>> {
  const due = await findDueNotificationDigests(
    db,
    new Date(now.getTime() - NOTIFICATION_EMAIL_WINDOW_MS),
    new Date(now.getTime() - NOTIFICATION_DIGEST_INTERVAL_MS),
  );
  const counts: Record<NotificationDigestOutcome, number> = { sent: 0, skipped: 0, missing: 0 };
  let failure: Error | undefined;
  for (const scope of due) {
    try {
      counts[await deliverNotificationDigest(db, deps, scope, now)]++;
    } catch (error) {
      failure ??= error instanceof Error ? error : new Error("Notification digest send failed", { cause: error });
    }
  }
  if (failure) throw failure;
  return counts;
}
