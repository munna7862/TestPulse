import { describe, expect, it } from "vitest";
import {
  CreatedWebhookResponseSchema,
  CreateWebhookBodySchema,
  UpdateWebhookBodySchema,
  WEBHOOK_EVENT_TYPES,
  WebhookUrlSchema,
} from "./webhooks";

describe("webhook schemas", () => {
  it("accepts public HTTPS URLs and refuses other schemes, IP literals and credentials", () => {
    expect(WebhookUrlSchema.safeParse("https://hooks.example.com/x?y=1").success).toBe(true);
    for (const url of [
      "http://hooks.example.com",
      "https://127.0.0.1/",
      "https://[::1]/",
      "https://u:p@hooks.example.com/",
      "https://u@hooks.example.com/",
    ]) {
      expect(WebhookUrlSchema.safeParse(url).success, url).toBe(false);
    }
    expect(WebhookUrlSchema.safeParse(`https://hooks.example.com/${"a".repeat(2048)}`).success).toBe(false);
  });

  it("requires distinct known events and defaults new webhooks to active", () => {
    const body = CreateWebhookBodySchema.parse({ url: "https://hooks.example.com", events: ["run.failed"] });
    expect(body.active).toBe(true);
    expect(
      CreateWebhookBodySchema.safeParse({ url: "https://hooks.example.com", events: [...WEBHOOK_EVENT_TYPES] }).success,
    ).toBe(true);
    expect(
      CreateWebhookBodySchema.safeParse({ url: "https://hooks.example.com", events: ["run.failed", "run.failed"] })
        .success,
    ).toBe(false);
    expect(CreateWebhookBodySchema.safeParse({ url: "https://hooks.example.com", events: [] }).success).toBe(false);
  });

  it("needs at least one field to update", () => {
    expect(UpdateWebhookBodySchema.safeParse({}).success).toBe(false);
    expect(UpdateWebhookBodySchema.safeParse({ active: false }).success).toBe(true);
    expect(UpdateWebhookBodySchema.safeParse({ extra: true }).success).toBe(false);
  });

  it("only returns secrets in the signing-secret format", () => {
    const webhook = {
      id: "01950000-0000-7000-8000-000000000001",
      projectId: "01950000-0000-7000-8000-000000000002",
      url: "https://hooks.example.com",
      events: ["run.failed"],
      active: true,
      createdById: "01950000-0000-7000-8000-000000000003",
      createdAt: "2026-12-12T00:00:00.000Z",
      updatedAt: "2026-12-12T00:00:00.000Z",
    };
    const secret = `whsec_${"A".repeat(43)}`;
    expect(CreatedWebhookResponseSchema.safeParse({ success: true, data: { ...webhook, secret } }).success).toBe(true);
    expect(
      CreatedWebhookResponseSchema.safeParse({ success: true, data: { ...webhook, secret: "plain" } }).success,
    ).toBe(false);
  });
});
