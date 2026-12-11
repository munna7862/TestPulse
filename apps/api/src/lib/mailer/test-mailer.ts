import type {
  Mailer,
  SendInvitationEmailOptions,
  SendNotificationEmailOptions,
  SendPasswordResetEmailOptions,
  SendVerificationEmailOptions,
} from "./types";

export interface SentEmail {
  type: "verification" | "password_reset" | "invitation";
  to: string;
  name: string;
  token: string;
  url: string;
  orgName?: string;
  role?: string;
  sentAt: Date;
}

export class TestMailer implements Mailer {
  private sent: SentEmail[] = [];

  async sendVerificationEmail(options: SendVerificationEmailOptions): Promise<void> {
    this.sent.push({
      type: "verification",
      to: options.to,
      name: options.name,
      token: options.token,
      url: options.verifyUrl,
      sentAt: new Date(),
    });
  }

  async sendPasswordResetEmail(options: SendPasswordResetEmailOptions): Promise<void> {
    this.sent.push({
      type: "password_reset",
      to: options.to,
      name: options.name,
      token: options.token,
      url: options.resetUrl,
      sentAt: new Date(),
    });
  }

  async sendInvitationEmail(options: SendInvitationEmailOptions): Promise<void> {
    this.sent.push({
      type: "invitation",
      to: options.to,
      name: options.inviterName,
      token: options.token,
      url: options.acceptUrl,
      orgName: options.orgName,
      role: options.role,
      sentAt: new Date(),
    });
  }

  private notifications: SendNotificationEmailOptions[] = [];

  async sendNotificationEmail(options: SendNotificationEmailOptions): Promise<void> {
    this.notifications.push(options);
  }

  /** Notification emails, kept apart from the token-bearing security emails above. */
  getNotificationEmails(): readonly SendNotificationEmailOptions[] {
    return this.notifications;
  }

  getSentEmails(): readonly SentEmail[] {
    return this.sent;
  }

  getLastEmail(): SentEmail | undefined {
    return this.sent[this.sent.length - 1];
  }

  findEmailsTo(email: string): SentEmail[] {
    return this.sent.filter((item) => item.to.toLowerCase() === email.toLowerCase());
  }

  clear(): void {
    this.sent = [];
    this.notifications = [];
  }
}
