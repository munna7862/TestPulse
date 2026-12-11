export interface SendVerificationEmailOptions {
  to: string;
  name: string;
  token: string;
  verifyUrl: string;
}

export interface SendPasswordResetEmailOptions {
  to: string;
  name: string;
  token: string;
  resetUrl: string;
}

export interface SendInvitationEmailOptions {
  to: string;
  inviterName: string;
  orgName: string;
  role: string;
  token: string;
  acceptUrl: string;
}

/** A notification email (P07-S02). Not a security email: it always carries an unsubscribe link for its category. */
export interface SendNotificationEmailOptions {
  to: string;
  name: string;
  subject: string;
  body: string;
  /** Absolute link to the page the notification is about. */
  actionUrl: string;
  /** Web page a person opens from the footer. */
  unsubscribeUrl: string;
  /** API endpoint for RFC 8058 one-click unsubscribe (`List-Unsubscribe-Post`). */
  oneClickUnsubscribeUrl: string;
  /** Plain words for the category, e.g. "quarantine updates". */
  categoryLabel: string;
  /** Stable per notification, so a retried send is delivered once. */
  idempotencyKey: string;
}

export interface Mailer {
  sendVerificationEmail(options: SendVerificationEmailOptions): Promise<void>;
  sendPasswordResetEmail(options: SendPasswordResetEmailOptions): Promise<void>;
  sendInvitationEmail(options: SendInvitationEmailOptions): Promise<void>;
  sendNotificationEmail(options: SendNotificationEmailOptions): Promise<void>;
}
