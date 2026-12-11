import { booleanString, DeploymentProfile, parseEnv, WebProxySecretSchema } from "@testpulse/shared";
import { z } from "zod";

/**
 * API environment (docs/ops/environment.md). Server-only: never import this from shared code.
 * Variables for later sprints (database, Redis, auth, mail) are added by those sprints.
 */
/** Blank values (e.g. `GOOGLE_CLIENT_ID=` in a .env file) count as "not configured". */
const optionalSecret = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === "" ? undefined : value.trim()));

const DEV_JWT_ACCESS_SECRET = "dev-jwt-access-secret-32-chars-long-min!!";
const DEV_JWT_REFRESH_SECRET = "dev-jwt-refresh-secret-32-chars-long-min!!";

const nonBlank = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === "" ? undefined : value.trim();

const httpUrl = z
  .string()
  .trim()
  .transform((value, ctx): string => {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        ctx.addIssue({ code: "custom", message: "URL must use http:// or https://." });
        return z.NEVER;
      }
      return value.replace(/\/+$/, "");
    } catch {
      ctx.addIssue({ code: "custom", message: "Must be a valid http:// or https:// URL." });
      return z.NEVER;
    }
  });

export const ApiEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DEPLOYMENT_PROFILE: DeploymentProfile.default("free"),
    HOST: z.string().default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    RUN_WORKERS_IN_PROCESS: booleanString.default(true),
    WEB_ORIGIN: httpUrl.default("http://localhost:3000"),
    APP_URL: httpUrl.default("http://localhost:3000"),
    JWT_ACCESS_SECRET: z.string().trim().min(16).default(DEV_JWT_ACCESS_SECRET),
    JWT_REFRESH_SECRET: z.string().trim().min(16).default(DEV_JWT_REFRESH_SECRET),
    /**
     * Which proxies may set X-Forwarded-For (security model §5): `false`, a hop count (`1` = trust only the proxy
     * that connects to us, e.g. Render's load balancer), or a comma-separated list of trusted proxy IPs/CIDRs.
     * `true` is rejected: it trusts every hop, so clients could spoof their IP and dodge per-IP rate limits.
     */
    TRUST_PROXY: z
      .string()
      .default("false")
      .transform((value, ctx): false | number | string[] => {
        const trimmed = value.trim().toLowerCase();
        if (trimmed === "false" || trimmed === "0" || trimmed === "") return false;
        if (trimmed === "true") {
          ctx.addIssue({
            code: "custom",
            message:
              "TRUST_PROXY=true trusts client-supplied X-Forwarded-For. Use a hop count (e.g. 1) or trusted proxy CIDRs.",
          });
          return z.NEVER;
        }
        if (/^\d+$/.test(trimmed)) {
          const hops = Number(trimmed);
          if (hops > 5) {
            ctx.addIssue({
              code: "custom",
              message: "TRUST_PROXY hop count must be 0-5; a larger count trusts client-written entries.",
            });
            return z.NEVER;
          }
          return hops;
        }
        return value
          .split(",")
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0);
      }),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1).optional(),
    WEB_PROXY_SHARED_SECRET: WebProxySecretSchema.optional(),
    GIT_COMMIT_SHA: z.string().optional(),
    GOOGLE_CLIENT_ID: optionalSecret,
    GOOGLE_CLIENT_SECRET: optionalSecret,
    GITHUB_CLIENT_ID: optionalSecret,
    GITHUB_CLIENT_SECRET: optionalSecret,
    /** Origin that providers redirect back to. Defaults to WEB_ORIGIN (same-origin `/api` proxy, first-party cookies). */
    OAUTH_REDIRECT_BASE_URL: optionalSecret,
    /** Upper bound for each outbound provider call (token exchange, profile). */
    OAUTH_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(10_000),
    /** Per-IP limit for OAuth start/callback (security model §5). */
    OAUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(30),
    /** Password login attempts per IP per minute (security model §5). */
    AUTH_RATE_LIMIT_LOGIN_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(10),
    /** Password login attempts per account (email) per 15 minutes, from any IP (security model §5). */
    AUTH_RATE_LIMIT_LOGIN_PER_EMAIL_PER_15_MIN: z.coerce.number().int().min(1).max(10_000).default(5),
    /** Register, resend-verification, forgot/reset password and verify-email requests per IP per hour. */
    AUTH_RATE_LIMIT_RECOVERY_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(20),
    /** Register, resend-verification and forgot-password requests per email per hour, from any IP. */
    AUTH_RATE_LIMIT_RECOVERY_PER_EMAIL_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(5),
    /**
     * Generic auth responses (register, resend-verification, forgot-password) never return sooner than this,
     * so response time cannot reveal whether an account exists (ADR-005 §9). 0 disables the floor.
     */
    AUTH_GENERIC_RESPONSE_MIN_MS: z.coerce.number().int().min(0).max(10_000).default(250),
    /** How account email (verification, password reset, invitations) is delivered. `file` and `smtp` are not built yet. */
    MAIL_TRANSPORT: z.enum(["console", "resend"]).default("console"),
    /** Sender shown on account email, e.g. `TestPulse <noreply@example.com>`. Required for `resend`. */
    MAIL_FROM: optionalSecret,
    RESEND_API_KEY: optionalSecret,
    /** Upper bound for one call to the mail provider. */
    MAIL_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(10_000),
    /**
     * Signs one-click email unsubscribe links (P07-S02). Outside production a fixed dev value is used when unset;
     * in production, unset means no link verifies and no notification email can carry one.
     */
    UNSUBSCRIBE_SIGNING_SECRET: optionalSecret.refine((value) => value === undefined || value.length >= 32, {
      message: "UNSUBSCRIBE_SIGNING_SECRET must be at least 32 characters.",
    }),
    /**
     * Encrypts webhook signing secrets at rest (P07-S05): 32 random bytes in base64. Outside production a fixed dev
     * key is used when unset; in production, unset means webhooks can't be created or rotated.
     */
    WEBHOOK_SECRET_ENCRYPTION_KEY: optionalSecret.refine(
      (value) => value === undefined || Buffer.from(value, "base64").length === 32,
      { message: "WEBHOOK_SECRET_ENCRYPTION_KEY must be 32 bytes encoded as base64." },
    ),
  })
  .superRefine((data, ctx) => {
    if (data.MAIL_TRANSPORT === "resend") {
      if (!data.RESEND_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["RESEND_API_KEY"],
          message: "RESEND_API_KEY is required when MAIL_TRANSPORT=resend.",
        });
      }
      if (!data.MAIL_FROM) {
        ctx.addIssue({
          code: "custom",
          path: ["MAIL_FROM"],
          message: "MAIL_FROM is required when MAIL_TRANSPORT=resend.",
        });
      }
    }
    if (data.NODE_ENV !== "production") return;
    if (data.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_SECRET || data.JWT_ACCESS_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_ACCESS_SECRET"],
        message: "JWT_ACCESS_SECRET must be at least 32 characters and not the dev default in production.",
      });
    }
    if (data.JWT_REFRESH_SECRET === DEV_JWT_REFRESH_SECRET || data.JWT_REFRESH_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_REFRESH_SECRET"],
        message: "JWT_REFRESH_SECRET must be at least 32 characters and not the dev default in production.",
      });
    }
    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_REFRESH_SECRET"],
        message: "JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET in production.",
      });
    }
  });
export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export function loadApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const webOrigin = nonBlank(source.WEB_ORIGIN);
  const appUrl = nonBlank(source.APP_URL) ?? webOrigin;
  // Render exposes the deployed commit as RENDER_GIT_COMMIT; the staging smoke check compares it via /health.
  return parseEnv(ApiEnvSchema, {
    ...source,
    WEB_ORIGIN: webOrigin,
    APP_URL: appUrl,
    WEB_PROXY_SHARED_SECRET: nonBlank(source.WEB_PROXY_SHARED_SECRET),
    GIT_COMMIT_SHA: source.GIT_COMMIT_SHA ?? source.RENDER_GIT_COMMIT,
    // Keep unit and integration suites fast; tests that check the floor set it explicitly.
    AUTH_GENERIC_RESPONSE_MIN_MS: source.AUTH_GENERIC_RESPONSE_MIN_MS ?? (source.NODE_ENV === "test" ? "0" : undefined),
  });
}
