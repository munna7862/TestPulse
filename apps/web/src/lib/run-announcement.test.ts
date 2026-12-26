import { describe, expect, it } from "vitest";
import { createAnnouncementScheduler, runAnnouncement } from "./run-announcement";

const counters = { total: 120, passed: 118, failed: 2, skipped: 0, flaky: 0, quarantinedFailed: 0 };

describe("runAnnouncement", () => {
  it("says where a running run stands in one sentence", () => {
    expect(runAnnouncement({ runNumber: 12, status: "RUNNING", counters, expectedTestCount: 500 })).toBe(
      "Run 12 in progress: 120 of 500 reported, 2 failed.",
    );
  });

  it("says how a run ended, keeping known quarantined failures apart", () => {
    expect(
      runAnnouncement({
        runNumber: 12,
        status: "FAILED",
        counters: { ...counters, quarantinedFailed: 1 },
        expectedTestCount: 500,
      }),
    ).toBe("Run 12 failed: 120 results, 1 new, 1 known (quarantined).");
    expect(runAnnouncement({ runNumber: 3, status: "TIMED_OUT", counters, expectedTestCount: null })).toBe(
      "Run 3 timed out: 120 results, 2 failed.",
    );
  });
});

describe("createAnnouncementScheduler", () => {
  function harness() {
    let clock = 0;
    const said: { at: number; text: string }[] = [];
    const timers: { at: number; run: () => void; cleared: boolean }[] = [];
    const scheduler = createAnnouncementScheduler({
      interval: 10_000,
      now: () => clock,
      announce: (text) => said.push({ at: clock, text }),
      setTimer: (run, delay) => {
        const timer = { at: clock + delay, run, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimer: (timer) => {
        (timer as { cleared: boolean }).cleared = true;
      },
    });
    const advance = (ms: number) => {
      const target = clock + ms;
      for (const timer of timers.filter((t) => !t.cleared && t.at <= target).sort((a, b) => a.at - b.at)) {
        clock = timer.at;
        timer.cleared = true;
        timer.run();
      }
      clock = target;
    };
    return { scheduler, said, advance };
  }

  it("[SC-UX-006] stays quiet on first load and reads at most one progress update per interval, ending on the latest", () => {
    const { scheduler, said, advance } = harness();
    scheduler.update("10 reported", false);
    expect(said).toEqual([]);
    advance(1_000);
    scheduler.update("20 reported", false);
    advance(2_000);
    scheduler.update("30 reported", false);
    advance(3_000);
    scheduler.update("40 reported", false);
    expect(said).toEqual([]);
    advance(4_000);
    expect(said).toEqual([{ at: 10_000, text: "40 reported" }]);
    advance(15_000);
    scheduler.update("50 reported", false);
    expect(said.at(-1)).toEqual({ at: 25_000, text: "50 reported" });
    scheduler.update("50 reported", false);
    expect(said).toHaveLength(2);
  });

  it("[SC-UX-006] reads a finished run at once and drops the progress update it replaces", () => {
    const { scheduler, said, advance } = harness();
    scheduler.update("10 reported", false);
    advance(1_000);
    scheduler.update("20 reported", false);
    advance(1_000);
    scheduler.update("Run passed", true);
    expect(said).toEqual([{ at: 2_000, text: "Run passed" }]);
    advance(20_000);
    expect(said).toHaveLength(1);
  });
});
