import type { ApiEnv } from "../../env";
import { ConsoleMailer } from "./console-mailer";
import { ResendMailer } from "./resend-mailer";
import type { Mailer } from "./types";

type MailEnv = Pick<
  ApiEnv,
  "NODE_ENV" | "MAIL_TRANSPORT" | "MAIL_FROM" | "RESEND_API_KEY" | "MAIL_PROVIDER_TIMEOUT_MS"
>;

/** Picks the transport named by MAIL_TRANSPORT. The env schema guarantees Resend's key and sender. */
export function createMailer(env: MailEnv, fetchImpl?: typeof fetch): Mailer {
  if (env.MAIL_TRANSPORT === "resend" && env.RESEND_API_KEY && env.MAIL_FROM) {
    return new ResendMailer({
      apiKey: env.RESEND_API_KEY,
      from: env.MAIL_FROM,
      timeoutMs: env.MAIL_PROVIDER_TIMEOUT_MS,
      fetchImpl,
    });
  }
  return new ConsoleMailer({ revealSecrets: env.NODE_ENV !== "production" });
}
