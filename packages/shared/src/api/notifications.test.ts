import { describe, expect, it } from "vitest";
import { NotificationPreferenceSchema, UpdateNotificationPreferencesBodySchema } from "./notifications";

describe("notification preference schemas", () => {
  it("[SC-NOT-020] accepts each type and channel once, with an empty list meaning off", () => {
    expect(
      UpdateNotificationPreferencesBodySchema.safeParse({
        preferences: [
          { eventType: "quarantine.created", channels: [] },
          { eventType: "annotation.mentioned", channels: ["EMAIL", "IN_APP"] },
        ],
      }).success,
    ).toBe(true);
    expect(
      NotificationPreferenceSchema.safeParse({
        eventType: "quarantine.overdue",
        channels: ["IN_APP"],
        isDefault: false,
      }).success,
    ).toBe(true);
  });

  it("[SC-NOT-020] refuses repeated types, repeated channels and unknown values", () => {
    for (const preferences of [
      [],
      [{ eventType: "quarantine.created", channels: ["EMAIL", "EMAIL"] }],
      [
        { eventType: "quarantine.created", channels: [] },
        { eventType: "quarantine.created", channels: ["IN_APP"] },
      ],
      [{ eventType: "run.failed", channels: ["EMAIL"] }],
      [{ eventType: "quarantine.created", channels: ["SMS"] }],
    ]) {
      expect(UpdateNotificationPreferencesBodySchema.safeParse({ preferences }).success).toBe(false);
    }
  });
});
