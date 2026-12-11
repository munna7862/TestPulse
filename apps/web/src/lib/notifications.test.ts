import { describe, expect, it } from "vitest";
import { notificationAge, notificationBellLabel, safeNotificationHref, unreadBadgeText } from "./notifications";

describe("notification bell helpers", () => {
  it("[SC-NOT-012] caps the badge, names the unread count and states a plain age", () => {
    expect(unreadBadgeText(0)).toBeNull();
    expect(unreadBadgeText(3)).toBe("3");
    expect(unreadBadgeText(9)).toBe("9");
    expect(unreadBadgeText(12)).toBe("9+");
    expect(notificationBellLabel(0)).toBe("Notifications");
    expect(notificationBellLabel(12)).toBe("Notifications, 12 unread");

    const now = new Date("2026-12-11T12:00:00Z");
    expect(notificationAge("2026-12-11T11:59:30Z", now)).toBe("just now");
    expect(notificationAge("2026-12-11T12:05:00Z", now)).toBe("just now");
    expect(notificationAge("2026-12-11T11:55:00Z", now)).toBe("5 min ago");
    expect(notificationAge("2026-12-11T09:00:00Z", now)).toBe("3 h ago");
    expect(notificationAge("2026-12-09T11:00:00Z", now)).toBe("2 d ago");
  });

  it("[SC-NOT-012] follows only in-app links", () => {
    expect(safeNotificationHref("/o/acme/p/web/quarantines/q1")).toBe("/o/acme/p/web/quarantines/q1");
    expect(safeNotificationHref("https://evil.example")).toBeNull();
    expect(safeNotificationHref("//evil.example/path")).toBeNull();
    expect(safeNotificationHref("/\\evil.example")).toBeNull();
    expect(safeNotificationHref("javascript:alert(1)")).toBeNull();
  });
});
