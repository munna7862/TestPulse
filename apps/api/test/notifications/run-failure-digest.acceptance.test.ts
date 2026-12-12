import { useTestDatabase } from "@testpulse/db/testing";
import { describe, expect, it } from "vitest";
import { TestMailer, type Mailer } from "../../src/lib/mailer";
import { verifyUnsubscribeToken } from "../../src/lib/unsubscribe-token";
import {
  deliverNotificationDigest,
  deliverNotificationEmail,
  NOTIFICATION_DIGEST_INTERVAL_MS,
  sendNotificationDigests,
  sweepNotificationEmails,
  type NotificationEmailDeps,
} from "../../src/queues/notification-email";
import { receiveRunCompletionEvent } from "../../src/queues/run-completion";

const database = useTestDatabase();
// Low-entropy test value (not a real secret), at least 32 characters.
const SECRET = "d".repeat(40);
const APP = "https://app.example.test";
// Digest discovery looks across every organization, so each test runs on its own day, days apart from the others
// and from rows written at the real time, which keeps one test's pending notifications out of another's window.
let start = new Date("2030-01-01T09:00:00.000Z");
const minutes = (n: number) => new Date(start.getTime() + n * 60_000);
const onDay = (day: number) => {
  start = new Date(Date.UTC(2030, 0, day, 9));
};

function queue() {
  const jobs: Array<{ name: string; data: { notificationId: string; orgId: string } }> = [];
  return {
    jobs,
    enqueue: async (name: string, data: unknown, opts?: { jobId?: string }) => {
      jobs.push({ name, data: data as { notificationId: string; orgId: string } });
      return opts?.jobId ?? "";
    },
  };
}

async function fixture(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  const owner = await db.user.create({ data: { name: "Asha", email: `${slug}-owner@example.test` } });
  const admin = await db.user.create({ data: { name: "Bo", email: `${slug}-admin@example.test` } });
  const member = await db.user.create({ data: { name: "Cy", email: `${slug}-member@example.test` } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: owner.id, role: "OWNER" },
      { orgId: org.id, userId: admin.id, role: "ADMIN" },
      { orgId: org.id, userId: member.id, role: "MEMBER" },
    ],
  });
  const web = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const api = await db.project.create({ data: { orgId: org.id, name: "Api", slug: "api" } });
  let n = 0;
  const notify = (
    type: string,
    createdAt: Date,
    extra: { userId?: string; projectId?: string; readAt?: Date } = {},
  ) => {
    const runNumber = ++n;
    return db.notification.create({
      data: {
        orgId: org.id,
        projectId: extra.projectId ?? web.id,
        userId: extra.userId ?? owner.id,
        type,
        title: `${type} ${runNumber}`,
        body: `Run #${runNumber} on main had 1 failed test.`,
        linkPath: `/o/${slug}/p/web/runs/${runNumber}`,
        dedupeKey: `${slug}-${runNumber}`,
        createdAt,
        readAt: extra.readAt ?? null,
      },
    });
  };
  const mailer = new TestMailer();
  const deps: NotificationEmailDeps = { mailer, appUrl: APP, unsubscribeSecret: SECRET };
  return { db, org, owner, admin, member, web, api, notify, mailer, deps };
}

describe("failed run notifications", () => {
  it("[SC-NOT-007] notifies owners and admins once when a run fails, and nobody when it recovers", async () => {
    const { db, org, owner, admin, web } = await fixture("run-failed-route");
    const finishedAt = minutes(0);
    const run = (runNumber: number, completionDomainEvent: "FAILED" | "RECOVERED") =>
      db.testRun.create({
        data: {
          projectId: web.id,
          runNumber,
          externalRunId: `ci:${runNumber}`,
          branch: "main",
          commitSha: "abcdef0",
          ciProvider: "github",
          runner: "playwright",
          reporterVersion: "1",
          shardTotal: 1,
          shardsCompleted: 1,
          status: completionDomainEvent === "FAILED" ? "FAILED" : "PASSED",
          totalCount: 10,
          passedCount: completionDomainEvent === "FAILED" ? 7 : 10,
          failedCount: completionDomainEvent === "FAILED" ? 3 : 0,
          startedAt: finishedAt,
          finishedAt,
          lastActivityAt: finishedAt,
          completionDispatchPending: true,
          completionDomainEvent,
        },
      });
    const failed = await run(42, "FAILED");
    const job = { orgId: org.id, projectId: web.id, runId: failed.id };

    const created = await receiveRunCompletionEvent(db, job, "FAILED", minutes(1));
    expect(created.map((row) => row.userId).sort()).toEqual([owner.id, admin.id].sort());
    await expect(receiveRunCompletionEvent(db, job, "FAILED", minutes(2))).resolves.toEqual([]);
    const rows = await db.notification.findMany({ where: { orgId: org.id } });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      type: "run.failed",
      projectId: web.id,
      title: "Run #42 failed in Web",
      body: "Run #42 on main in Web had 3 failed tests.",
      linkPath: "/o/run-failed-route/p/web/runs/42",
      emailHandledAt: null,
    });

    const recovered = await run(43, "RECOVERED");
    await expect(
      receiveRunCompletionEvent(db, { ...job, runId: recovered.id }, "RECOVERED", minutes(3)),
    ).resolves.toEqual([]);
    await expect(db.notification.count({ where: { orgId: org.id } })).resolves.toBe(2);
  });

  it("[SC-NOT-007] sends one digest for 20 failures in an hour while an SLA escalation is emailed at once", async () => {
    onDay(10);
    const { db, org, owner, notify, mailer, deps } = await fixture("run-failed-digest");
    for (let i = 0; i < 20; i++) await notify("run.failed", minutes(i * 3));
    const escalation = await notify("quarantine.sla_escalated", minutes(30));

    // At 09:31 the escalation is queued for its own email straight away; the failures wait for the digest.
    const q = queue();
    await expect(sweepNotificationEmails(db, q, minutes(31))).resolves.toBe(1);
    expect(q.jobs.map((job) => job.data.notificationId)).toEqual([escalation.id]);
    await expect(
      deliverNotificationEmail(db, deps, { notificationId: escalation.id, orgId: org.id }, minutes(31)),
    ).resolves.toBe("sent");
    await expect(sendNotificationDigests(db, deps, minutes(31))).resolves.toEqual({ sent: 0, skipped: 0, missing: 0 });
    expect(mailer.getNotificationEmails().map((email) => email.categoryLabel)).toEqual(["quarantine updates"]);

    // An hour after the first failure, all 20 go out together in one email.
    const due = new Date(start.getTime() + NOTIFICATION_DIGEST_INTERVAL_MS);
    await expect(sendNotificationDigests(db, deps, due)).resolves.toEqual({ sent: 1, skipped: 0, missing: 0 });
    const emails = mailer.getNotificationEmails();
    expect(emails).toHaveLength(2);
    const digest = emails[1];
    expect(digest).toMatchObject({
      to: owner.email,
      subject: "20 test runs failed",
      body: "20 test runs failed in Web. The latest: Run #20 on main had 1 failed test.",
      actionUrl: `${APP}/o/run-failed-digest/p/web/runs/20`,
      categoryLabel: "failed run digests",
    });
    expect(digest?.idempotencyKey).toMatch(/^notification-digest\//u);
    const token = new URL(digest?.unsubscribeUrl ?? "").searchParams.get("token") ?? "";
    expect(verifyUnsubscribeToken(SECRET, token)).toEqual({ userId: owner.id, category: "runs" });
    await expect(db.notification.count({ where: { orgId: org.id, emailHandledAt: null } })).resolves.toBe(0);

    // Nothing is sent twice, and a new failure starts the next hour's digest.
    await notify("run.failed", minutes(61));
    await expect(sendNotificationDigests(db, deps, minutes(62))).resolves.toEqual({ sent: 0, skipped: 0, missing: 0 });
    await expect(sendNotificationDigests(db, deps, minutes(121))).resolves.toEqual({ sent: 1, skipped: 0, missing: 0 });
    expect(mailer.getNotificationEmails()[2]).toMatchObject({
      subject: "run.failed 22",
      body: "Run #22 on main had 1 failed test.",
    });
  });

  it("[SC-NOT-007] names each project, keeps recipients apart and skips read or unsubscribed digests", async () => {
    onDay(20);
    const { db, org, owner, admin, member, api, notify, mailer, deps } = await fixture("run-failed-split");
    await notify("run.failed", minutes(0));
    await notify("run.failed", minutes(5), { projectId: api.id });
    await notify("run.failed", minutes(10), { projectId: api.id });
    await notify("run.failed", minutes(0), { userId: admin.id });
    await db.emailUnsubscribe.create({ data: { userId: admin.id, category: "runs" } });
    await notify("run.failed", minutes(0), { userId: member.id, readAt: minutes(1) });

    await expect(sendNotificationDigests(db, deps, minutes(60))).resolves.toEqual({ sent: 1, skipped: 2, missing: 0 });
    expect(mailer.getNotificationEmails()).toEqual([
      expect.objectContaining({
        to: owner.email,
        subject: "3 test runs failed",
        body: "3 test runs failed in Web (1), Api (2). The latest: Run #3 on main had 1 failed test.",
      }),
    ]);
    await expect(db.notification.count({ where: { orgId: org.id, emailHandledAt: null } })).resolves.toBe(0);
    await expect(deliverNotificationDigest(db, deps, { orgId: org.id, userId: owner.id }, minutes(61))).resolves.toBe(
      "missing",
    );
  });

  it("[SC-NOT-007] leaves a digest pending when the send fails, and still sends the others", async () => {
    onDay(30);
    const { db, org, owner, admin, notify, deps } = await fixture("run-failed-retry");
    await notify("run.failed", minutes(0));
    await notify("run.failed", minutes(0), { userId: admin.id });
    const sent: string[] = [];
    const flaky: Mailer = {
      sendVerificationEmail: deps.mailer.sendVerificationEmail.bind(deps.mailer),
      sendPasswordResetEmail: deps.mailer.sendPasswordResetEmail.bind(deps.mailer),
      sendInvitationEmail: deps.mailer.sendInvitationEmail.bind(deps.mailer),
      sendNotificationEmail: async (options) => {
        if (options.to === owner.email && !sent.includes("failed-once")) {
          sent.push("failed-once");
          throw new Error("provider unavailable");
        }
        sent.push(options.to);
      },
    };
    const flakyDeps = { ...deps, mailer: flaky };

    await expect(sendNotificationDigests(db, flakyDeps, minutes(60))).rejects.toThrow("provider unavailable");
    expect(sent).toEqual(["failed-once", admin.email]);
    await expect(db.notification.count({ where: { orgId: org.id, emailHandledAt: null } })).resolves.toBe(1);
    await expect(sendNotificationDigests(db, flakyDeps, minutes(61))).resolves.toEqual({
      sent: 1,
      skipped: 0,
      missing: 0,
    });
    expect(sent).toEqual(["failed-once", admin.email, owner.email]);
  });
});
