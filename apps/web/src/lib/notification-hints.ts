import { NotificationNewEventSchema } from "@testpulse/shared";

/**
 * In-tab relay for `notification:new`. The server joins every authenticated socket to the user's own room, so the
 * page's existing live connection already receives these hints; the bell listens here instead of opening a second
 * connection. A hint only triggers a REST refetch; nothing from the event is shown.
 */
const listeners = new Set<() => void>();
const seen = new Set<string>();

export function onNotificationHint(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function relayNotificationHint(value: unknown): boolean {
  const event = NotificationNewEventSchema.safeParse(value);
  if (!event.success || seen.has(event.data.eventId)) return false;
  seen.add(event.data.eventId);
  if (seen.size > 256) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  for (const listener of listeners) listener();
  return true;
}
