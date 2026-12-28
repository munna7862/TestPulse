import os from "node:os";
import pg from "pg";
import { afterAll } from "vitest";

const proto = pg.Query.prototype;
const { submit, handleReadyForQuery, handleError } = proto;
const pending = new WeakMap();
const rows = [];
let row, cpu;
proto.submit = function (...args) {
  if (row) pending.set(this, performance.now());
  return submit.apply(this, args);
};
proto.handleReadyForQuery = function (...args) {
  const at = pending.get(this);
  if (at !== undefined && row) {
    const ms = performance.now() - at;
    row.queries++;
    row.pg += ms;
    if (this.text.includes('UPDATE "TestCase" AS stored')) {
      row.summary += ms;
      row.updates++;
    }
  }
  return handleReadyForQuery.apply(this, args);
};
proto.handleError = function (...args) {
  if (row) row.errors++;
  return handleError.apply(this, args);
};
afterAll(() => {
  Object.assign(proto, { submit, handleReadyForQuery, handleError });
  delete globalThis.profile;
});
globalThis.profile = {
  start() {
    cpu = process.cpuUsage();
  },
  stage() {
    row.times.push(performance.now());
  },
  batch() {
    row = { begin: performance.now(), times: [], queries: 0, pg: 0, summary: 0, updates: 0, errors: 0 };
    rows.push(row);
  },
  report(elapsed) {
    const usage = process.cpuUsage(cpu);
    row = undefined;
    const batches = rows.map(({ begin, times, ...stats }, i) => {
      const [a, b, c, d, e, f] = times;
      if (times.length !== 6 || stats.updates !== 1 || stats.errors) throw new Error("Probe incomplete");
      return {
        ms: (rows[i + 1]?.begin ?? rows[0].begin + elapsed) - begin,
        prep: b - a,
        discover: d - c,
        store: f - e,
        ...stats,
      };
    });
    if (batches.length !== 10) throw new Error("Missing batches");
    console.info(
      "RUNNER_PROFILE " +
        JSON.stringify(
          {
            elapsed,
            usage,
            peakKiB: process.resourceUsage().maxRSS,
            cpu: os.cpus()[0]?.model,
            parallel: os.availableParallelism(),
            ram: os.totalmem(),
            batches,
          },
          (_, v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v),
        ),
    );
  },
};
