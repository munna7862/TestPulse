import { useTestDatabase } from "@testpulse/db/testing";
import { describe, expect, it } from "vitest";
import { loadApiEnv } from "../../src/env";
import { TestMailer, type Mailer } from "../../src/lib/mailer";
import { verifyUnsubscribeToken } from "../../src/lib/unsubscribe-token";
import {
  deliverNotificationEmail,
  notificationEmailDeps,
  sweepNotificationEmails,
  type NotificationEmailDeps,
} from "../../src/queues/notification-email";

const database = useTestDatabase();
const now = new Date("2026-12-12T01:00:00.000Z");
// Low-entropy test value (not a real secret), at least 32 characters.
const SECRET = "u".repeat(40);
const APP = "https://app.example.test";

function queue() {
  const jobs: Array<{ name: string; data: { notificationId: string; orgId: string }; jobId?: string }> = [];
  return {
    jobs,
    enqueue: async (name: string, data: unknown, opts?: { jobId?: string }) => {
      jobs.push({
        name,
        data: data as { notificationId: string; orgId: string },
        ...(opts?.jobId ? { jobId: opts.jobId } : {}),
      });
      return opts?.jobId ?? "";
    },
  };
}

async function fixture(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  const user = await db.user.create({ data: { name: "Asha", email: `${slug}@example.test` } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  let n = 0;
  const notify = (type: string, extra: { userId?: string; createdAt?: Date; readAt?: Date } = {}) =>
    db.notification.create({
      data: {
        orgId: org.id,
        userId: extra.userId ?? user.id,
        type,
        title: `${type} title`,
        body: `${type} body`,
        linkPath: "/o/acme/p/web/tests/1",
        dedupeKey: `${slug}-${n++}`,
        createdAt: extra.createdAt ?? new Date(now.getTime() - 60_000),
        readAt: extra.readAt ?? null,
      },
    });
  const mailer = new TestMailer();
  const deps: NotificationEmailDeps = { mailer, appUrl: APP, unsubscribeSecret: SECRET };
  return { db, org, user, notify, mailer, deps };
}

describe("notification email", () => {
  it("[SC-NOT-019] emails each recent notification once, with its link and a one-click unsubscribe", async () => {
    const { db, org, user, notify, mailer, deps } = await fixture("email-send");
    const sla = await notify("quarantine.sla_warning");
    await notify("quarantine.overdue", { createdAt: new Date(now.getTime() - 25 * 60 * 60_000) });
    await notify("run.failed");

    const q = queue();
    await expect(sweepNotificationEmails(db, q, now)).resolves.toBe(1);
    expect(q.jobs).toEqual([
      {
        name: "notification.email",
        data: { notificationId: sla.id, orgId: org.id },
        jobId: `notification.email_${sla.id}`,
      },
    ]);

    await expect(deliverNotificationEmail(db, deps, { notificationId: sla.id, orgId: org.id }, now)).resolves.toBe(
      "sent",
    );
    const [email] = mailer.getNotificationEmails();
    expect(email).toMatchObject({
      to: user.email,
      name: "Asha",
      subject: "quarantine.sla_warning title",
      body: "quarantine.sla_warning body",
      actionUrl: `${APP}/o/acme/p/web/tests/1`,
      categoryLabel: "quarantine updates",
      idempotencyKey: `notification-email/${sla.id}`,
    });
    const token = new URL(email?.unsubscribeUrl ?? "").searchParams.get("token") ?? "";
    expect(email?.unsubscribeUrl).toBe(`${APP}/unsubscribe?token=${token}`);
    expect(email?.oneClickUnsubscribeUrl).toBe(`${APP}/api/v1/unsubscribe?token=${token}`);
    expect(verifyUnsubscribeToken(SECRET, token)).toEqual({ userId: user.id, category: "quarantine" });

    await expect(db.notification.findFirst({ where: { id: sla.id } })).resolves.toMatchObject({ emailHandledAt: now });
    await expect(deliverNotificationEmail(db, deps, { notificationId: sla.id, orgId: org.id }, now)).resolves.toBe(
      "already-handled",
    );
    await expect(sweepNotificationEmails(db, queue(), now)).resolves.toBe(0);
    expect(mailer.getNotificationEmails()).toHaveLength(1);
  });

  it("[SC-NOT-005] skips a category the user unsubscribed from, and read, departed or deleted recipients", async () => {
    const { db, org, user, notify, mailer, deps } = await fixture("email-skip");
    await db.emailUnsubscribe.create({ data: { userId: user.id, category: "quarantine" } });
    const unsubscribed = await notify("quarantine.created");
    const mention = await notify("annotation.mentioned");
    const read = await notify("annotation.mentioned", { readAt: now });
    const leaver = await db.user.create({ data: { name: "Lee", email: "email-skip-lee@example.test" } });
    const departed = await notify("annotation.mentioned", { userId: leaver.id });
    const gone = await db.user.create({
      data: { name: "Gone", email: "email-skip-gone@example.test", deletedAt: now },
    });
    await db.orgMember.create({ data: { orgId: org.id, userId: gone.id, role: "MEMBER" } });
    const deleted = await notify("annotation.mentioned", { userId: gone.id });

    const outcomes = [];
    for (const row of [unsubscribed, mention, read, departed, deleted]) {
      outcomes.push(await deliverNotificationEmail(db, deps, { notificationId: row.id, orgId: org.id }, now));
    }
    expect(outcomes).toEqual(["skipped", "sent", "skipped", "skipped", "skipped"]);
    expect(mailer.getNotificationEmails().map((email) => email.categoryLabel)).toEqual(["comment mentions"]);
    await expect(db.notification.count({ where: { orgId: org.id, emailHandledAt: null } })).resolves.toBe(0);
    await expect(
      deliverNotificationEmail(
        db,
        deps,
        { notificationId: mention.id, orgId: "019b0000-0000-7000-8000-0000000000ff" },
        now,
      ),
    ).resolves.toBe("missing");
  });

  it("[SC-NOT-004] leaves a failed send pending so the retry delivers it", async () => {
    const { db, org, notify, deps } = await fixture("email-retry");
    const row = await notify("quarantine.closed");
    let attempts = 0;
    const flaky: Mailer = {
      ...deps.mailer,
      sendVerificationEmail: deps.mailer.sendVerificationEmail.bind(deps.mailer),
      sendPasswordResetEmail: deps.mailer.sendPasswordResetEmail.bind(deps.mailer),
      sendInvitationEmail: deps.mailer.sendInvitationEmail.bind(deps.mailer),
      sendNotificationEmail: async () => {
        attempts++;
        if (attempts === 1) throw new Error("provider down");
      },
    };
    const job = { notificationId: row.id, orgId: org.id };
    await expect(deliverNotificationEmail(db, { ...deps, mailer: flaky }, job, now)).rejects.toThrow("provider down");
    await expect(db.notification.findFirst({ where: { id: row.id } })).resolves.toMatchObject({ emailHandledAt: null });
    await expect(deliverNotificationEmail(db, { ...deps, mailer: flaky }, job, now)).resolves.toBe("sent");
    expect(attempts).toBe(2);
  });

  it("[SC-NOT-019] is on only where email can be delivered and unsubscribed from", () => {
    const prod = {
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "test-access-secret-at-least-32-chars-long",
      JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-chars-long",
      APP_URL: APP,
    };
    const mailer = new TestMailer();
    expect(notificationEmailDeps(loadApiEnv({ APP_URL: APP }), mailer)).toMatchObject({ appUrl: APP });
    expect(notificationEmailDeps(loadApiEnv(prod), mailer)).toBeUndefined();
    expect(notificationEmailDeps(loadApiEnv({ ...prod, UNSUBSCRIBE_SIGNING_SECRET: SECRET }), mailer)).toBeUndefined();
    const resend = { ...prod, MAIL_TRANSPORT: "resend", MAIL_FROM: "noreply@example.test", RESEND_API_KEY: "re_x" };
    expect(notificationEmailDeps(loadApiEnv(resend), mailer)).toBeUndefined();
    expect(notificationEmailDeps(loadApiEnv({ ...resend, UNSUBSCRIBE_SIGNING_SECRET: SECRET }), mailer)).toEqual({
      mailer,
      appUrl: APP,
      unsubscribeSecret: SECRET,
    });
  });
});
