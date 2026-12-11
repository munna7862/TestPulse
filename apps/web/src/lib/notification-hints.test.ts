import { expect, it, vi } from "vitest";
import { onNotificationHint, relayNotificationHint } from "./notification-hints";

const hint = (eventId: string) => ({
  eventId,
  type: "notification:new",
  version: 1,
  occurredAt: "2026-12-11T20:00:00.000Z",
  orgId: "01950000-0000-7000-8000-000000000001",
  payload: {
    notificationId: "01950000-0000-7000-8000-000000000301",
    type: "annotation.mentioned",
    title: "Asha mentioned you",
    linkPath: "/o/team/p/checkout/tests/1",
  },
});

it("[SC-NOT-003] tells each listener once per valid hint and ignores repeats, bad events and removed listeners", () => {
  const first = vi.fn();
  const second = vi.fn();
  const stopFirst = onNotificationHint(first);
  const stopSecond = onNotificationHint(second);

  expect(relayNotificationHint(hint("01KBE2E4C0DB8VTTDRQPTTYZ1K"))).toBe(true);
  expect(relayNotificationHint(hint("01KBE2E4C0DB8VTTDRQPTTYZ1K"))).toBe(false);
  expect(relayNotificationHint({ ...hint("01KBE2E4C0DB8VTTDRQPTTYZ1M"), payload: { body: "secret" } })).toBe(false);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);

  stopFirst();
  relayNotificationHint(hint("01KBE2E4C0DB8VTTDRQPTTYZ1N"));
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(2);
  stopSecond();
});
