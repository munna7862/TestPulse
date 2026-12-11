import { EnvValidationError } from "@testpulse/shared";
import { describe, expect, it } from "vitest";
import { loadApiEnv } from "../../src/env";
import { ConsoleMailer, createMailer, MailDeliveryError, RESEND_EMAILS_URL, ResendMailer } from "../../src/lib/mailer";

const API_KEY = "re_test_secret_key_123";

interface Captured {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init: init ?? {} });
    return respond();
  }) as typeof fetch;
  return { calls, impl };
}

function sentBody(call: Captured): { from: string; to: string[]; subject: string; text: string; html: string } {
  return JSON.parse(call.init.body as string) as {
    from: string;
    to: string[];
    subject: string;
    text: string;
    html: string;
  };
}

describe("Resend mail transport", () => {
  it("[SC-NOT-016] sends verification, reset and invitation email with the configured sender and key", async () => {
    const { calls, impl } = fakeFetch(() => new Response(JSON.stringify({ id: "m1" }), { status: 200 }));
    const mailer = new ResendMailer({ apiKey: API_KEY, from: "TestPulse <noreply@example.com>", fetchImpl: impl });

    await mailer.sendVerificationEmail({
      to: "ana@example.com",
      name: "Ana",
      token: "tok-1",
      verifyUrl: "https://app.example.com/verify?token=tok-1",
    });
    await mailer.sendPasswordResetEmail({
      to: "ana@example.com",
      name: "Ana",
      token: "tok-2",
      resetUrl: "https://app.example.com/reset?token=tok-2",
    });
    await mailer.sendInvitationEmail({
      to: "bo@example.com",
      inviterName: "Ana",
      orgName: "Acme <QA>",
      role: "MEMBER",
      token: "tok-3",
      acceptUrl: "https://app.example.com/invite?token=tok-3&x=1",
    });

    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.url).toBe(RESEND_EMAILS_URL);
      expect(call.init.method).toBe("POST");
      expect(call.init.headers).toMatchObject({ authorization: `Bearer ${API_KEY}` });
      expect(sentBody(call).from).toBe("TestPulse <noreply@example.com>");
    }
    const [verify, reset, invite] = calls.map(sentBody);
    expect(verify?.to).toEqual(["ana@example.com"]);
    expect(verify?.subject).toBe("Confirm your TestPulse email address");
    expect(verify?.text).toContain("https://app.example.com/verify?token=tok-1");
    expect(reset?.subject).toBe("Reset your TestPulse password");
    expect(reset?.html).toContain('href="https://app.example.com/reset?token=tok-2"');
    expect(invite?.to).toEqual(["bo@example.com"]);
    expect(invite?.subject).toBe("Ana invited you to Acme <QA> on TestPulse");
    // HTML escapes names and links so an org name cannot inject markup.
    expect(invite?.html).toContain("Acme &#60;QA&#62;");
    expect(invite?.html).toContain("token=tok-3&#38;x=1");
    expect(invite?.html).not.toContain("<QA>");
  });

  it("[SC-NOT-016] reports a refused or unreachable provider without the key or the message", async () => {
    const refused = fakeFetch(() => new Response(`{"error":"invalid key ${API_KEY}"}`, { status: 401 }));
    const mailer = new ResendMailer({ apiKey: API_KEY, from: "noreply@example.com", fetchImpl: refused.impl });
    const send = () =>
      mailer.sendPasswordResetEmail({ to: "a@example.com", name: "A", token: "tok", resetUrl: "https://x/reset" });

    const error = await send().then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as MailDeliveryError).status).toBe(401);
    expect(String((error as Error).message)).not.toContain(API_KEY);
    expect(String((error as Error).message)).not.toContain("https://x/reset");

    const down = fakeFetch(() => Promise.reject(new TypeError(`connect failed ${API_KEY}`)));
    const offline = new ResendMailer({ apiKey: API_KEY, from: "noreply@example.com", fetchImpl: down.impl });
    await expect(
      offline.sendVerificationEmail({ to: "a@example.com", name: "A", token: "t", verifyUrl: "https://x/v" }),
    ).rejects.toThrow("Mail provider could not be reached");
  });

  it("[SC-NOT-019] sends notification email with one-click unsubscribe headers and an idempotency key", async () => {
    const { calls, impl } = fakeFetch(() => new Response("{}", { status: 200 }));
    const mailer = new ResendMailer({ apiKey: API_KEY, from: "noreply@example.com", fetchImpl: impl });
    await mailer.sendNotificationEmail({
      to: "ana@example.com",
      name: "Ana",
      subject: "Quarantine SLA reached",
      body: "“checkout <flow>” passed its SLA.",
      actionUrl: "https://app.example.com/o/acme/p/web/quarantines",
      unsubscribeUrl: "https://app.example.com/unsubscribe?token=t1",
      oneClickUnsubscribeUrl: "https://app.example.com/api/v1/unsubscribe?token=t1",
      categoryLabel: "quarantine updates",
      idempotencyKey: "notification-email/n1",
    });
    const [call] = calls;
    expect(call?.init.headers).toMatchObject({ "idempotency-key": "notification-email/n1" });
    const body = JSON.parse(call?.init.body as string) as {
      subject: string;
      text: string;
      html: string;
      headers: Record<string, string>;
    };
    expect(body.subject).toBe("Quarantine SLA reached");
    expect(body.headers).toEqual({
      "List-Unsubscribe": "<https://app.example.com/api/v1/unsubscribe?token=t1>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(body.text).toContain("Unsubscribe: https://app.example.com/unsubscribe?token=t1");
    expect(body.html).toContain("checkout &#60;flow&#62;");
    expect(body.html).toContain('<a href="https://app.example.com/unsubscribe?token=t1">Unsubscribe</a>');
  });

  it("[SC-NOT-016] picks Resend only when configured, and requires its key and sender", () => {
    expect(createMailer(loadApiEnv({}))).toBeInstanceOf(ConsoleMailer);
    const env = loadApiEnv({ MAIL_TRANSPORT: "resend", RESEND_API_KEY: API_KEY, MAIL_FROM: "noreply@example.com" });
    expect(createMailer(env)).toBeInstanceOf(ResendMailer);
    expect(() => loadApiEnv({ MAIL_TRANSPORT: "resend", MAIL_FROM: "noreply@example.com" })).toThrow(
      EnvValidationError,
    );
    expect(() => loadApiEnv({ MAIL_TRANSPORT: "resend", RESEND_API_KEY: API_KEY })).toThrow(EnvValidationError);
    expect(() => loadApiEnv({ MAIL_TRANSPORT: "smtp" })).toThrow(EnvValidationError);
  });
});
