import type { WebhookDelivery } from "@testpulse/shared";
import { describe, expect, it } from "vitest";
import { ApiClientError } from "./api-client";
import { canManageWebhooks, describeDelivery, formatWebhookError, validateWebhookUrl } from "./webhooks";

const base: WebhookDelivery = {
  id: "0193b3a0-0000-7000-8000-000000000001",
  eventId: "0193b3a0-0000-7000-8000-000000000002",
  eventType: "run.failed",
  status: "SUCCEEDED",
  attempts: 1,
  responseCode: 200,
  latencyMs: 40,
  error: null,
  nextAttemptAt: null,
  deliveredAt: "2026-12-12T00:00:00.000Z",
  createdAt: "2026-12-12T00:00:00.000Z",
};

describe("webhook settings helpers", () => {
  it("[SC-WH-006] lets only owners and admins manage webhooks", () => {
    expect(canManageWebhooks("OWNER")).toBe(true);
    expect(canManageWebhooks("ADMIN")).toBe(true);
    expect(canManageWebhooks("MEMBER")).toBe(false);
    expect(canManageWebhooks("VIEWER")).toBe(false);
  });

  it("[SC-WH-006] accepts only public https URLs without credentials", () => {
    expect(validateWebhookUrl(" https://hooks.example.com/testpulse ")).toBeNull();
    expect(validateWebhookUrl("http://hooks.example.com")).not.toBeNull();
    expect(validateWebhookUrl("https://user:pass@hooks.example.com")).not.toBeNull();
    expect(validateWebhookUrl("not a url")).not.toBeNull();
  });

  it("[SC-WH-006] describes each delivery result in one line", () => {
    expect(describeDelivery(base)).toBe("Delivered (200)");
    expect(describeDelivery({ ...base, status: "PENDING", attempts: 0, responseCode: null })).toBe("Waiting to send");
    expect(describeDelivery({ ...base, status: "PENDING", attempts: 2 })).toBe("Retrying after 2 tries");
    expect(describeDelivery({ ...base, status: "FAILED", attempts: 5, error: "The endpoint answered 500" })).toBe(
      "Failed after 5 tries: The endpoint answered 500",
    );
  });

  it("[SC-WH-006] shows the API's own sentence for conflicts and fixed copy otherwise", () => {
    const limit = new ApiClientError(409, { code: "CONFLICT", message: "A project can have at most 10 webhooks." });
    expect(formatWebhookError(limit, "fallback")).toBe("A project can have at most 10 webhooks.");
    const forbidden = new ApiClientError(403, { code: "FORBIDDEN", message: "internal detail" });
    expect(formatWebhookError(forbidden, "fallback")).toBe("Only organization owners and admins can manage webhooks.");
    expect(formatWebhookError(new Error("boom"), "fallback")).toBe("fallback");
  });
});
