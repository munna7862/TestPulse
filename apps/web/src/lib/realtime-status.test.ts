import { expect, it } from "vitest";
import { realtimeStatus, subscribeRealtimeStatus, trackRealtimeConnection } from "./realtime-status";

it("[SC-RT-009] combines open live connections into one header status", () => {
  let changes = 0;
  const unsubscribe = subscribeRealtimeStatus(() => changes++);
  expect(realtimeStatus()).toBeNull();

  const runs = trackRealtimeConnection();
  expect(realtimeStatus()).toBe("reconnecting");
  const flaky = trackRealtimeConnection();
  flaky.set("polling");
  expect(realtimeStatus()).toBe("offline");
  runs.set("live");
  expect(realtimeStatus()).toBe("live");

  runs.release();
  expect(realtimeStatus()).toBe("offline");
  runs.set("live"); // A released connection no longer counts.
  expect(realtimeStatus()).toBe("offline");
  flaky.set("connecting");
  expect(realtimeStatus()).toBe("reconnecting");
  flaky.release();
  flaky.release();
  expect(realtimeStatus()).toBeNull();
  expect(changes).toBe(6);
  unsubscribe();
});
