import { setTimeout as delay } from "node:timers/promises";
import {
  ApiFailureSchema,
  INGEST_RESULT_BATCH_BYTES,
  RunSummaryResponseSchema,
  StartRunResponseSchema,
  type RunSummary,
  type CompleteRunBody,
  type ResultsBatchBody,
  type StartRunBody,
} from "@testpulse/shared";
import type { IngestConfig } from "./config";

type TestResult = ResultsBatchBody["results"][number];
const batchSize = 200;
const bufferLimit = 2000;
const bufferBytes = 16_000_000;
const deliveryWarning = "[TestPulse] Result delivery failed or was incomplete.";
const maxResponseBytes = 16_384;
const maxSummaryBytes = 1_000_000;

export async function readJson(response: Response, limit = maxResponseBytes): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing ingestion response");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) throw new Error("Invalid ingestion response data");
      bytes += value.byteLength;
      if (bytes > limit) throw new Error("Ingestion response exceeded its size limit");
      chunks.push(value);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
    return parsed;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function warnDelivery(): void {
  console.warn(deliveryWarning);
}

export class ReporterSession {
  private readonly cancelled = new AbortController();
  private readonly timer: NodeJS.Timeout;
  private readonly runId: Promise<string | undefined>;
  private readonly pending: Array<{ json: string; bytes: number }> = [];
  private pendingBytes = 0;
  private sending: Promise<void> | undefined;
  private stopped = false;
  private dropped = false;

  constructor(
    private readonly config: IngestConfig,
    run: StartRunBody,
  ) {
    this.shardIndex = run.shardIndex;
    this.runId = this.post(config.runsUrl, JSON.stringify(run), 60_000)
      .then(async (response) => StartRunResponseSchema.parse(await readJson(response)).data.runId)
      .catch(() => {
        this.stop();
        return undefined;
      });
    this.timer = setInterval(() => {
      void this.flush();
    }, 1_000).unref();
  }

  private readonly shardIndex: number;

  add(result: TestResult): void {
    if (this.stopped) return;
    const json = JSON.stringify(result);
    const bytes = Buffer.byteLength(json) + 1;
    if (this.pending.length >= bufferLimit || this.pendingBytes + bytes > bufferBytes) {
      this.dropped = true;
      return;
    }
    this.pending.push({ json, bytes });
    this.pendingBytes += bytes;
    if (this.pending.length >= batchSize) void this.flush();
  }

  drop(): void {
    this.dropped = true;
  }

  /** Resolves to the run ID once every result was delivered and the shard completed. */
  async finish(outcome: CompleteRunBody["outcome"]): Promise<string | undefined> {
    clearInterval(this.timer);
    const timeout = setTimeout(() => this.cancelled.abort(), this.config.finalFlushTimeoutMs);
    try {
      const runId = await this.runId;
      await this.flush();
      if (runId && !this.stopped && !this.dropped) {
        const body = JSON.stringify({ shardIndex: this.shardIndex, outcome, finishedAt: new Date().toISOString() });
        await this.send(`${this.config.runsUrl}/${runId}/complete`, body);
        return runId;
      }
    } catch {
      this.stop();
    } finally {
      clearTimeout(timeout);
      if (this.stopped || this.dropped) warnDelivery();
    }
    return undefined;
  }

  async summary(runId: string): Promise<RunSummary> {
    const response = await fetch(`${this.config.runsUrl}/${runId}/summary`, {
      headers: { authorization: `Bearer ${this.config.apiKey}` },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Run summary request failed");
    }
    return RunSummaryResponseSchema.parse(await readJson(response, maxSummaryBytes)).data;
  }

  private stop(): void {
    clearInterval(this.timer);
    this.stopped = true;
    this.pending.length = 0;
    this.pendingBytes = 0;
  }

  private flush(): Promise<void> {
    if (!this.sending && this.pending.length && !this.stopped) {
      this.sending = this.drain()
        .catch(() => this.stop())
        .finally(() => {
          this.sending = undefined;
        });
    }
    return this.sending ?? Promise.resolve();
  }

  private async drain(): Promise<void> {
    const runId = await this.runId;
    if (!runId) return;
    while (this.pending.length) {
      const batchId = crypto.randomUUID();
      const prefix = `{"batchId":"${batchId}","shardIndex":${this.shardIndex},"results":[`;
      let bytes = Buffer.byteLength(prefix) + 2;
      const rows: string[] = [];
      for (const row of this.pending) {
        if (rows.length === batchSize || bytes + row.bytes > INGEST_RESULT_BATCH_BYTES) break;
        bytes += row.bytes;
        rows.push(row.json);
      }
      if (rows.length === 0) throw new Error("Result exceeds the allowed batch size");
      this.pendingBytes -= this.pending.splice(0, rows.length).reduce((total, row) => total + row.bytes, 0);
      await this.send(`${this.config.runsUrl}/${runId}/results`, `${prefix}${rows.join(",")}]}`);
    }
  }

  private async send(url: string, body: string): Promise<void> {
    const response = await this.post(url, body, 10_000);
    await response.body?.cancel();
  }

  private async post(url: string, body: string, timeoutMs: number): Promise<Response> {
    const signal = AbortSignal.any([this.cancelled.signal, AbortSignal.timeout(timeoutMs)]);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let response: Response | undefined;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${this.config.apiKey}`, "content-type": "application/json" },
          body,
          signal,
          redirect: "error",
        });
      } catch {
        signal.throwIfAborted();
      }
      if (response?.ok) return response;
      if (response?.status === 429) {
        const limit = ApiFailureSchema.safeParse(await readJson(response).catch(() => undefined));
        if (limit.data?.error.code === "QUOTA_EXCEEDED") break;
      } else {
        await response?.body?.cancel();
      }
      if (response && response.status !== 429 && response.status < 500) break;
      if (attempt < 2) {
        const retryAfter = response?.headers.get("retry-after");
        const requestedDelay =
          retryAfter === undefined || retryAfter === null
            ? Number.NaN
            : /^\d+$/.test(retryAfter)
              ? Number(retryAfter) * 1000
              : Date.parse(retryAfter) - Date.now();
        await delay(
          Number.isFinite(requestedDelay) && requestedDelay > 0
            ? Math.min(requestedDelay, timeoutMs)
            : 150 * 2 ** attempt + Math.floor(Math.random() * 100),
          undefined,
          { signal },
        );
      }
    }
    throw new Error("Ingestion request failed");
  }
}
