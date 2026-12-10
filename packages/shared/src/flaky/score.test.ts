import { expect, it } from "vitest";
import { scoreFlakiness, type FlakyObservation } from "./score";

const config = { window: 10, transitionThreshold: 3, trackedBranches: ["main", "release"] };
const history = (statuses: readonly FlakyObservation["status"][], branch = "main"): FlakyObservation[] =>
  statuses.map((status, i) => ({
    status,
    branch,
    commitSha: i.toString(16).padStart(7, "0"),
    retryCount: status === "FLAKY" ? 1 : 0,
  }));

const passing = (count: number) => history(Array.from({ length: count }, () => "PASSED"));
const P = "PASSED";
const F = "FAILED";
const R = "FLAKY";
const S = "SKIPPED";

it("[SC-FLK-001] reports a single retry flake as suspected, even without transition samples", () => {
  expect(scoreFlakiness(history([R], "feature/test"), config)).toEqual({
    state: "SUSPECTED",
    score: 35,
    reasons: [{ kind: "retry-flakes", count: 1 }],
  });
});

it("[SC-FLK-002] reports two retry flakes only if both are in the configured window", () => {
  const rows = history([R, P, R]);
  expect(scoreFlakiness(rows, config)).toMatchObject({ state: "FLAKY", score: 75, reasons: [{ count: 2 }] });
  expect(scoreFlakiness(rows, { ...config, window: 2 })).toMatchObject({ state: "SUSPECTED", score: 35 });
  expect(scoreFlakiness(history(Array.from({ length: 10 }, () => R)), config).score).toBe(100);
});

it("[SC-FLK-003] catches exact same-commit pass/fail disagreement across runs", () => {
  const rows = history([P, S, F]);
  const pass = { ...rows[0], status: P, branch: "main", retryCount: 0, commitSha: "abcdef0" } as const;
  const fail = { ...pass, status: F, branch: "feature/test", commitSha: "ABCDEF0" } as const;
  expect(scoreFlakiness([pass, fail], config)).toEqual({
    state: "FLAKY",
    score: 90,
    reasons: [{ kind: "same-commit", count: 1 }],
  });
  expect(scoreFlakiness([pass, { ...fail, commitSha: "abcdef000000" }], config).state).toBe("STABLE");
  expect(scoreFlakiness(rows, config).state).toBe("STABLE");
});

it("[SC-FLK-004] counts transitions per tracked branch and applies the configured threshold", () => {
  const alternating = history([P, F, P, F, P, F, P, F, P, F]);
  expect(scoreFlakiness(alternating, config)).toEqual({
    state: "FLAKY",
    score: 90,
    reasons: [{ kind: "transitions", branch: "main", count: 9 }],
  });
  const four = history([P, F, P, F, P]);
  expect(scoreFlakiness(four, config)).toMatchObject({ state: "SUSPECTED", score: 40 });
  const three = history([P, F, P, F, F]);
  expect(scoreFlakiness(three, config).state).toBe("SUSPECTED");
  expect(scoreFlakiness(three, { ...config, transitionThreshold: 4 }).state).toBe("STABLE");
  const release = history([P, F, S, F, P, F, P], "release").map((row) => ({ ...row, commitSha: row.commitSha + "1" }));
  expect(scoreFlakiness([...release, ...passing(6)], config).reasons).toEqual([
    { kind: "transitions", branch: "release", count: 4 },
  ]);
});

it("[SC-FLK-005] stays stable for a consistent regression or consistently passing test", () => {
  for (const rows of [history([F, F, F, F, P, P, P]), passing(8), []]) {
    expect(scoreFlakiness(rows, config)).toEqual({ state: "STABLE", score: 0, reasons: [] });
  }
});

it("[SC-FLK-006] does not confuse a single fix with flaky behavior", () => {
  expect(scoreFlakiness(history([P, P, P, F, F, F]), config).state).toBe("STABLE");
});

it("[SC-FLK-007] ignores undersampling, noise on untracked branches and differences between branches", () => {
  const release = history([F, F, F, F, F], "release").map((row) => ({ ...row, commitSha: row.commitSha + "1" }));
  const mixed = release.flatMap<FlakyObservation>((row, index) => [
    row,
    { ...row, status: P, branch: "main", commitSha: index.toString(16).padStart(7, "0") },
  ]);
  for (const rows of [history([P, F, P, F]), history([P, F, P, F, P, F], "feature/test"), mixed]) {
    expect(scoreFlakiness(rows, config).state).toBe("STABLE");
  }
});

it("[SC-FLK-008] requires twenty consecutive tracked passes without retries to clear a flag", () => {
  const previous = { state: "FLAKY", score: 90 } as const;
  const untracked = history([F], "feature/test");
  const retriedPass = { status: P, retryCount: 1, branch: "release", commitSha: "7654321" } as const;
  for (const interruption of [history([S]), [retriedPass], history([F])]) {
    expect(scoreFlakiness([...passing(19), ...interruption, ...passing(20)], config, previous)).toEqual({
      ...previous,
      reasons: [{ kind: "awaiting-clean-passes", count: 19 }],
    });
  }
  expect(scoreFlakiness([...untracked, ...passing(20), ...history([R, R])], config, previous)).toEqual({
    state: "STABLE",
    score: 0,
    reasons: [],
  });
  expect(scoreFlakiness(history([R]), config, previous)).toMatchObject({ state: "FLAKY", score: 90 });
  expect(scoreFlakiness(history([R, R]), config, { state: "SUSPECTED", score: 35 }).state).toBe("FLAKY");
});
