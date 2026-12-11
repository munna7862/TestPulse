import { appendFile } from "node:fs/promises";
import { RUN_SUMMARY_LIST_LIMIT, type RunSummary, type RunSummaryTest } from "@testpulse/shared";

const summaryWarning = "[TestPulse] Could not write the GitHub job summary.";
const statusLabels: Record<RunSummary["status"], string> = {
  RUNNING: "Running",
  PASSED: "Passed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  TIMED_OUT: "Timed out",
};

// Test titles and paths come from the suite, so they render as plain text only.
function plain(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\\`*_{}[\]()#+\-.!|~]/g, (character) => `\\${character}`)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function href(url: string): string {
  return new URL(url).href.replaceAll("(", "%28").replaceAll(")", "%29");
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return "under 1s";
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function section(heading: string, tests: RunSummaryTest[]): string[] {
  if (tests.length === 0) return [];
  const lines = [
    `#### ${heading} (${tests.length === RUN_SUMMARY_LIST_LIMIT ? `first ${tests.length}` : tests.length})`,
    "",
  ];
  for (const test of tests)
    lines.push(`- [${plain(test.title)}](${href(test.testCaseUrl)}) in ${plain(test.filePath)}`);
  lines.push("");
  return lines;
}

export function renderJobSummary(summary: RunSummary): string {
  const { counters } = summary;
  return [
    `### TestPulse run #${summary.runNumber}: ${statusLabels[summary.status]}`,
    "",
    "| Total | Passed | Failed | Skipped | Flaky | Quarantined failures |",
    "| ---: | ---: | ---: | ---: | ---: | ---: |",
    `| ${counters.total} | ${counters.passed} | ${counters.failed} | ${counters.skipped} | ${counters.flaky} | ${counters.quarantinedFailed} |`,
    "",
    ...(summary.durationMs === undefined ? [] : [`Duration: ${duration(summary.durationMs)}`, ""]),
    ...section("New failures", summary.newFailures),
    ...section("Quarantined failures", summary.quarantinedFailures),
    ...section("Flaky tests", summary.flaky),
    `[Open the run in TestPulse](${href(summary.dashboardUrl)})`,
    "",
  ].join("\n");
}

export async function writeJobSummary(path: string, read: () => Promise<RunSummary>): Promise<void> {
  try {
    await appendFile(path, `${renderJobSummary(await read())}\n`, "utf8");
  } catch {
    console.warn(summaryWarning);
  }
}
