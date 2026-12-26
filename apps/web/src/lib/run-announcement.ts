import { reportedRunCount, runFailureSummary, type ProjectRun } from "./runs";

/** How often a screen reader hears progress on a running run (FR-UX-04: throttled and meaningful). */
export const RUN_ANNOUNCE_INTERVAL_MS = 10_000;

const finishedLabels: Record<Exclude<ProjectRun["status"], "RUNNING">, string> = {
  PASSED: "passed",
  FAILED: "failed",
  CANCELLED: "was cancelled",
  TIMED_OUT: "timed out",
};

/** One sentence a screen reader can read on its own, e.g. "Run 12 in progress: 120 of 500 reported, 2 failed." */
export function runAnnouncement(run: Pick<ProjectRun, "runNumber" | "status" | "counters" | "expectedTestCount">) {
  const failures = runFailureSummary(run.counters);
  if (run.status === "RUNNING") {
    return `Run ${run.runNumber} in progress: ${reportedRunCount(run)}, ${failures}.`;
  }
  return `Run ${run.runNumber} ${finishedLabels[run.status]}: ${reportedRunCount(run)}, ${failures}.`;
}

/**
 * Decides what the live region says and when. Progress is coalesced to at most one announcement per interval,
 * always ending on the latest text; a finished run is announced at once. The page's first text is not read out,
 * since the heading already says it.
 */
export function createAnnouncementScheduler({
  interval = RUN_ANNOUNCE_INTERVAL_MS,
  now,
  announce,
  setTimer,
  clearTimer,
}: {
  interval?: number;
  now: () => number;
  announce: (text: string) => void;
  setTimer: (callback: () => void, delay: number) => unknown;
  clearTimer: (timer: unknown) => void;
}) {
  let last: string | undefined;
  let lastAnnouncedAt = Number.NEGATIVE_INFINITY;
  let pending: string | undefined;
  let timer: unknown;

  const flush = () => {
    timer = undefined;
    if (pending === undefined) return;
    announce(pending);
    lastAnnouncedAt = now();
    pending = undefined;
  };

  return {
    update(text: string, final: boolean) {
      if (last === undefined) {
        last = text;
        lastAnnouncedAt = now();
        return;
      }
      if (text === last) return;
      last = text;
      pending = text;
      if (final) {
        if (timer !== undefined) clearTimer(timer);
        flush();
        return;
      }
      const wait = lastAnnouncedAt + interval - now();
      if (wait <= 0) {
        if (timer !== undefined) clearTimer(timer);
        flush();
      } else if (timer === undefined) {
        timer = setTimer(flush, wait);
      }
    },
    dispose() {
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
    },
  };
}
