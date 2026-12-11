import type {
  Mailer,
  SendInvitationEmailOptions,
  SendNotificationEmailOptions,
  SendPasswordResetEmailOptions,
  SendVerificationEmailOptions,
} from "./types";

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";

export interface ResendMailerOptions {
  apiKey: string;
  from: string;
  timeoutMs?: number;
  /** Injected in tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

interface Message {
  to: string;
  subject: string;
  /** Paragraphs of plain text. */
  lines: string[];
  action: { label: string; url: string };
  footer: string;
  /** Extra email headers, e.g. `List-Unsubscribe`. */
  headers?: Record<string, string>;
  /** Footer link, shown after the footer text. */
  footerLink?: { label: string; url: string };
  idempotencyKey?: string;
}

/** Thrown when the provider refuses or cannot be reached. Never carries the API key or the message body. */
export class MailDeliveryError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "MailDeliveryError";
  }
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/gu, (char) => `&#${char.charCodeAt(0)};`);

function render(message: Message): { text: string; html: string } {
  const footerText = message.footerLink
    ? `${message.footer} ${message.footerLink.label}: ${message.footerLink.url}`
    : message.footer;
  const text = [...message.lines, `${message.action.label}: ${message.action.url}`, footerText].join("\n\n");
  const footerLink = message.footerLink
    ? ` <a href="${escapeHtml(message.footerLink.url)}">${escapeHtml(message.footerLink.label)}</a>`
    : "";
  const paragraphs = message.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  const html =
    `<!doctype html><html><body style="font-family:sans-serif;line-height:1.5">${paragraphs}` +
    `<p><a href="${escapeHtml(message.action.url)}">${escapeHtml(message.action.label)}</a></p>` +
    `<p style="color:#555;font-size:13px">${escapeHtml(message.footer)}${footerLink}</p></body></html>`;
  return { text, html };
}

/** Sends account email through the Resend HTTP API (docs/ops/environment.md, MAIL_TRANSPORT=resend). */
export class ResendMailer implements Mailer {
  private readonly apiKey: string;
  private readonly from: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor({ apiKey, from, timeoutMs = 10_000, fetchImpl = fetch }: ResendMailerOptions) {
    this.apiKey = apiKey;
    this.from = from;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  sendVerificationEmail(options: SendVerificationEmailOptions): Promise<void> {
    return this.send({
      to: options.to,
      subject: "Confirm your TestPulse email address",
      lines: [`Hi ${options.name},`, "Please confirm your email address to finish setting up your TestPulse account."],
      action: { label: "Confirm email address", url: options.verifyUrl },
      footer: "If you did not create a TestPulse account, you can ignore this email.",
    });
  }

  sendPasswordResetEmail(options: SendPasswordResetEmailOptions): Promise<void> {
    return this.send({
      to: options.to,
      subject: "Reset your TestPulse password",
      lines: [`Hi ${options.name},`, "Someone asked to reset the password for your TestPulse account."],
      action: { label: "Choose a new password", url: options.resetUrl },
      footer: "If you did not ask for this, you can ignore this email and your password stays the same.",
    });
  }

  sendInvitationEmail(options: SendInvitationEmailOptions): Promise<void> {
    return this.send({
      to: options.to,
      subject: `${options.inviterName} invited you to ${options.orgName} on TestPulse`,
      lines: [`${options.inviterName} invited you to join ${options.orgName} on TestPulse as ${options.role}.`],
      action: { label: "Accept invitation", url: options.acceptUrl },
      footer: "If you were not expecting this invitation, you can ignore this email.",
    });
  }

  sendNotificationEmail(options: SendNotificationEmailOptions): Promise<void> {
    return this.send({
      to: options.to,
      subject: options.subject,
      lines: [`Hi ${options.name},`, options.body],
      action: { label: "Open in TestPulse", url: options.actionUrl },
      footer: `You get this email for ${options.categoryLabel} in TestPulse.`,
      footerLink: { label: "Unsubscribe", url: options.unsubscribeUrl },
      headers: {
        "List-Unsubscribe": `<${options.oneClickUnsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      idempotencyKey: options.idempotencyKey,
    });
  }

  private async send(message: Message): Promise<void> {
    const { text, html } = render(message);
    let response: Response;
    try {
      response = await this.fetchImpl(RESEND_EMAILS_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
          ...(message.idempotencyKey ? { "idempotency-key": message.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          text,
          html,
          ...(message.headers ? { headers: message.headers } : {}),
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError" ? "timed out" : "could not be reached";
      throw new MailDeliveryError(`Mail provider ${reason}`);
    }
    if (!response.ok) {
      // The response body can echo the request, so it is not included.
      throw new MailDeliveryError(`Mail provider refused the message (HTTP ${response.status})`, response.status);
    }
  }
}
