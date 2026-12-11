import type { NotificationPreference } from "@testpulse/shared";
import { expect, it } from "vitest";
import { changedPreferences, toggleChannel } from "./notification-preferences";

const saved: NotificationPreference[] = [
  { eventType: "quarantine.created", channels: ["IN_APP", "EMAIL"], isDefault: true },
  { eventType: "annotation.mentioned", channels: ["IN_APP"], isDefault: false },
];

it("[SC-NOT-022] toggles one channel for one type and sends only the types that changed", () => {
  const offEmail = toggleChannel(saved, "quarantine.created", "EMAIL", false);
  expect(offEmail[0]).toEqual({ eventType: "quarantine.created", channels: ["IN_APP"], isDefault: false });
  expect(offEmail[1]).toBe(saved[1]);

  const onEmail = toggleChannel(offEmail, "annotation.mentioned", "EMAIL", true);
  expect(onEmail[1]?.channels).toEqual(["IN_APP", "EMAIL"]);
  expect(changedPreferences(saved, onEmail).map((item) => item.eventType)).toEqual([
    "quarantine.created",
    "annotation.mentioned",
  ]);

  const back = toggleChannel(offEmail, "quarantine.created", "EMAIL", true);
  expect(changedPreferences(saved, back)).toEqual([]);
});
