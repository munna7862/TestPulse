import { Readable } from "node:stream";
import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { type AnalyticsExportQuery, analyticsRate } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import { encodeCsv } from "../../lib/csv";

/** Largest export served (P08-S04 task 6); anything bigger is refused with a hint to narrow the range. */
export const MAX_ANALYTICS_EXPORT_ROWS = 100_000;
const PAGE_SIZE = 2_000;

type Cell = string | number | null;
type CaseDayRow = {
  date: Date;
  testCaseId: string;
  resultCount: number;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  skippedCount: number;
  avgDurationMs: number | null;
};
type Row = Record<string, Cell>;

const dailyColumns = [
  "date",
  "branch",
  "runCount",
  "passedRunCount",
  "failedRunCount",
  "runPassRate",
  "resultCount",
  "passedResultCount",
  "failedResultCount",
  "flakyResultCount",
  "skippedResultCount",
  "testPassRate",
  "avgRunDurationMs",
  "p95RunDurationMs",
] as const;

const testCaseColumns = [
  "date",
  "testCaseId",
  "title",
  "resultCount",
  "passedCount",
  "failedCount",
  "flakyCount",
  "skippedCount",
  "failureRate",
  "avgDurationMs",
] as const;

const isoDay = (value: Date) => value.toISOString().slice(0, 10);

export interface AnalyticsExport {
  filename: string;
  contentType: string;
  body: Readable;
}

/**
 * Builds a streamed CSV or JSON export of one analytics view for the request's project. Rows come from the
 * pre-computed daily tables through the tenant client, a page at a time, so large exports never sit in memory.
 * The row count is checked before anything is sent: above `maxRows` the request fails with 413.
 */
export async function prepareAnalyticsExport(
  db: PrismaClient,
  scope: { orgId: string; projectId: string; userId: string },
  query: AnalyticsExportQuery,
  maxRows = MAX_ANALYTICS_EXPORT_ROWS,
): Promise<AnalyticsExport> {
  const tenant = createTenantDb(db, scope);
  const date = { gte: new Date(`${query.from}T00:00:00.000Z`), lte: new Date(`${query.to}T00:00:00.000Z`) };
  const columns = query.view === "daily" ? dailyColumns : testCaseColumns;

  const total =
    query.view === "daily"
      ? await tenant.projectDailyMetric.count({ where: { branch: query.branch, date } })
      : await tenant.testCaseDailyMetric.count({ where: { date } });
  if (total > maxRows) {
    throw new ApiError(
      413,
      `This export has ${total.toLocaleString("en-US")} rows, over the ${maxRows.toLocaleString("en-US")} row limit. Pick a shorter date range and try again.`,
      "PAYLOAD_TOO_LARGE",
    );
  }

  async function* dailyPages(): AsyncGenerator<Row[]> {
    const rows = await tenant.projectDailyMetric.findMany({
      where: { branch: query.branch, date },
      orderBy: { date: "asc" },
    });
    yield rows.map((row) => ({
      date: isoDay(row.date),
      branch: row.branch,
      runCount: row.runCount,
      passedRunCount: row.passedRunCount,
      failedRunCount: row.failedRunCount,
      runPassRate: analyticsRate(row.passedRunCount, row.runCount),
      resultCount: row.resultCount,
      passedResultCount: row.passedResultCount,
      failedResultCount: row.failedResultCount,
      flakyResultCount: row.flakyResultCount,
      skippedResultCount: row.skippedResultCount,
      testPassRate: analyticsRate(row.passedResultCount, row.resultCount - row.skippedResultCount),
      avgRunDurationMs: row.avgRunDurationMs,
      p95RunDurationMs: row.p95RunDurationMs,
    }));
  }

  async function* testCasePages(): AsyncGenerator<Row[]> {
    let after: { date: Date; testCaseId: string } | null = null;
    for (;;) {
      const rows: CaseDayRow[] = await tenant.testCaseDailyMetric.findMany({
        where: after
          ? {
              date,
              OR: [{ date: { gt: after.date } }, { date: after.date, testCaseId: { gt: after.testCaseId } }],
            }
          : { date },
        orderBy: [{ date: "asc" }, { testCaseId: "asc" }],
        take: PAGE_SIZE,
      });
      if (rows.length === 0) return;
      const ids = [...new Set(rows.map((row) => row.testCaseId))];
      const cases = await tenant.testCase.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } });
      const titles = new Map(cases.map((testCase) => [testCase.id, testCase.title]));
      yield rows.map((row) => ({
        date: isoDay(row.date),
        testCaseId: row.testCaseId,
        title: titles.get(row.testCaseId) ?? null,
        resultCount: row.resultCount,
        passedCount: row.passedCount,
        failedCount: row.failedCount,
        flakyCount: row.flakyCount,
        skippedCount: row.skippedCount,
        failureRate: analyticsRate(row.failedCount, row.resultCount),
        avgDurationMs: row.avgDurationMs,
      }));
      if (rows.length < PAGE_SIZE) return;
      const last = rows[rows.length - 1];
      if (!last) return;
      after = { date: last.date, testCaseId: last.testCaseId };
    }
  }

  const pages = query.view === "daily" ? dailyPages() : testCasePages();

  async function* csv(): AsyncGenerator<string> {
    yield encodeCsv([[...columns]]);
    for await (const rows of pages) {
      yield encodeCsv(rows.map((row) => columns.map((column) => (row[column] === null ? null : String(row[column])))));
    }
  }

  async function* json(): AsyncGenerator<string> {
    const head = [`"view":${JSON.stringify(query.view)}`, `"from":"${query.from}"`, `"to":"${query.to}"`];
    yield `{"success":true,"data":{${head.join(",")},"rows":[`;
    let first = true;
    for await (const rows of pages) {
      for (const row of rows) {
        yield (first ? "" : ",") + JSON.stringify(row);
        first = false;
      }
    }
    yield "]}}";
  }

  const name = `analytics-${query.view}-${query.from}-to-${query.to}`;
  return query.format === "csv"
    ? { filename: `${name}.csv`, contentType: "text/csv; charset=utf-8", body: Readable.from(csv()) }
    : { filename: `${name}.json`, contentType: "application/json; charset=utf-8", body: Readable.from(json()) };
}
