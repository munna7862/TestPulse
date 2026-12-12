import {
  can,
  CreatedWebhookResponseSchema,
  type CreateWebhookBody,
  type OrgRole,
  RotatedWebhookSecretResponseSchema,
  type UpdateWebhookBody,
  type Webhook,
  type WebhookDelivery,
  WebhookDeliverySchema,
  type WebhookEventType,
  WebhookSchema,
  WebhookTestResponseSchema,
  WebhookUrlSchema,
} from "@testpulse/shared";
import { z } from "zod";
import { ApiClientError, type ApiClientOptions, createApiClient } from "./api-client";

export type CreatedWebhook = z.infer<typeof CreatedWebhookResponseSchema>["data"];

/** Plain-language names for each event, in the order the API lists them. */
export const WEBHOOK_EVENT_LABELS: Readonly<Record<WebhookEventType, string>> = {
  "run.failed": "A run fails",
  "run.recovered": "A run passes again",
  "test.flaky_detected": "A test turns flaky",
  "quarantine.created": "A test is quarantined",
  "quarantine.closed": "A quarantine ends",
  "quarantine.sla_warning": "A quarantine nears its SLA",
  "quarantine.sla_escalated": "A quarantine is escalated",
  "quarantine.overdue": "A quarantine is overdue",
};

/** The number of deliveries the settings page shows for one webhook. */
export const RECENT_DELIVERY_COUNT = 20;

const WEBHOOK_ERROR_COPY: Readonly<Record<string, string>> = {
  FORBIDDEN: "Only organization owners and admins can manage webhooks.",
  NOT_FOUND: "This webhook or delivery is no longer available.",
  VALIDATION_ERROR: "Enter a public HTTPS URL and choose at least one event.",
  SERVICE_UNAVAILABLE: "Webhooks aren't set up on this server yet.",
};

export interface WebhooksClient {
  list(projectId: string, signal?: AbortSignal): Promise<Webhook[]>;
  create(projectId: string, body: CreateWebhookBody): Promise<CreatedWebhook>;
  update(projectId: string, webhookId: string, body: UpdateWebhookBody): Promise<Webhook>;
  remove(projectId: string, webhookId: string): Promise<void>;
  rotateSecret(projectId: string, webhookId: string): Promise<string>;
  sendTest(projectId: string, webhookId: string): Promise<void>;
  listDeliveries(projectId: string, webhookId: string, signal?: AbortSignal): Promise<WebhookDelivery[]>;
  redeliver(projectId: string, webhookId: string, deliveryId: string): Promise<WebhookDelivery>;
}

/** True when `role` may create, change, test or delete project webhooks (`webhook.manage`). */
export function canManageWebhooks(role: OrgRole): boolean {
  return can(role, "webhook.manage");
}

/** Checks the URL before calling the API; the API also refuses private and local hosts. */
export function validateWebhookUrl(url: string): string | null {
  return WebhookUrlSchema.safeParse(url.trim()).success ? null : "Enter a public URL that starts with https://.";
}

/**
 * Maps an API failure to safe copy. A 409 carries the API's own plain sentence (such as the
 * ten-webhook limit or "turn the webhook on first"), so it is shown as written.
 */
export function formatWebhookError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiClientError)) return fallback;
  if (error.error.code === "CONFLICT") return error.error.message;
  return WEBHOOK_ERROR_COPY[error.error.code] ?? fallback;
}

/** One line on a delivery's result for the log. */
export function describeDelivery(delivery: WebhookDelivery): string {
  if (delivery.status === "SUCCEEDED") {
    return `Delivered${delivery.responseCode ? ` (${delivery.responseCode})` : ""}`;
  }
  const tries = `${delivery.attempts} ${delivery.attempts === 1 ? "try" : "tries"}`;
  if (delivery.status === "PENDING") return delivery.attempts === 0 ? "Waiting to send" : `Retrying after ${tries}`;
  return `Failed after ${tries}${delivery.error ? `: ${delivery.error}` : ""}`;
}

/** A Node.js snippet that checks the `x-testpulse-signature` header, shown with a new secret. */
export function buildSignatureSnippet(): string {
  return `import { createHmac, timingSafeEqual } from "node:crypto";

// body is the raw request body as a string; secret comes from process.env.
export function isFromTestPulse(headers, body, secret = process.env.TESTPULSE_WEBHOOK_SECRET) {
  const timestamp = headers["x-testpulse-timestamp"];
  const expected = "v1=" + createHmac("sha256", secret).update(\`\${timestamp}.\${body}\`).digest("hex");
  const received = String(headers["x-testpulse-signature"] ?? "");
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300;
  return fresh && received.length === expected.length && timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}`;
}

/** Typed client for the project webhook endpoints. */
export function createWebhooksClient(options?: ApiClientOptions): WebhooksClient {
  const req = createApiClient(options);
  const base = (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/webhooks`;
  const one = (projectId: string, webhookId: string) => `${base(projectId)}/${encodeURIComponent(webhookId)}`;
  return {
    list: (projectId, signal) =>
      req({ path: base(projectId), schema: z.array(WebhookSchema), ...(signal ? { signal } : {}) }),
    create: (projectId, body) =>
      req({ method: "POST", path: base(projectId), body, schema: CreatedWebhookResponseSchema.shape.data }),
    update: (projectId, webhookId, body) =>
      req({ method: "PATCH", path: one(projectId, webhookId), body, schema: WebhookSchema }),
    remove: (projectId, webhookId) => req({ method: "DELETE", path: one(projectId, webhookId), schema: z.undefined() }),
    rotateSecret: async (projectId, webhookId) =>
      (
        await req({
          method: "POST",
          path: `${one(projectId, webhookId)}/rotate-secret`,
          schema: RotatedWebhookSecretResponseSchema.shape.data,
        })
      ).secret,
    sendTest: async (projectId, webhookId) => {
      await req({
        method: "POST",
        path: `${one(projectId, webhookId)}/test`,
        schema: WebhookTestResponseSchema.shape.data,
      });
    },
    listDeliveries: (projectId, webhookId, signal) =>
      req({
        path: `${one(projectId, webhookId)}/deliveries?limit=${RECENT_DELIVERY_COUNT}`,
        schema: z.array(WebhookDeliverySchema),
        ...(signal ? { signal } : {}),
      }),
    redeliver: (projectId, webhookId, deliveryId) =>
      req({
        method: "POST",
        path: `${one(projectId, webhookId)}/deliveries/${encodeURIComponent(deliveryId)}/redeliver`,
        schema: WebhookDeliverySchema,
      }),
  };
}

export const webhooksClient = createWebhooksClient();
