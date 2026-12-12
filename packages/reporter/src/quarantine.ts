import { fingerprintTest, QuarantinedTestsResponseSchema } from "@testpulse/shared";
import type { IngestConfig, PlaywrightReporterOptions } from "./config";
import { readJson } from "./session";

export type QuarantineMode = "advisory" | "non-blocking";

type TestIdentity = Parameters<typeof fingerprintTest>[0];

const SNAPSHOT_TIMEOUT_MS = 60_000;
const SNAPSHOT_MAX_BYTES = 4_000_000;

export function quarantineMode(options: PlaywrightReporterOptions, env: NodeJS.ProcessEnv): QuarantineMode {
  return (options.quarantineMode ?? env.TESTPULSE_QUARANTINE_MODE?.trim()) === "non-blocking"
    ? "non-blocking"
    : "advisory";
}

async function fetchQuarantined(config: IngestConfig): Promise<ReadonlySet<string>> {
  const response = await fetch(new URL("/api/v1/ingest/quarantined-tests", config.runsUrl), {
    headers: { authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Quarantine list unavailable");
  }
  return new Set(QuarantinedTestsResponseSchema.parse(await readJson(response, SNAPSHOT_MAX_BYTES)).identifiers);
}

/**
 * Opt-in non-blocking mode (PRD §6): a failed run may pass in the runner only when every failure belongs to a test
 * with an open quarantine. The list is read once at run start; if it can't be read, the run stays failed.
 */
export class QuarantineGate {
  private readonly snapshot: Promise<ReadonlySet<string> | undefined>;
  private readonly failures: Promise<string | undefined>[] = [];
  private unknownFailure = false;

  constructor(config: IngestConfig) {
    this.snapshot = fetchQuarantined(config).catch(() => undefined);
  }

  /** Records a final failure. Without an identity the failure can't be matched, so the run can't be unblocked. */
  failed(identity: TestIdentity | undefined): void {
    if (!identity) {
      this.unknownFailure = true;
      return;
    }
    this.failures.push(fingerprintTest(identity).catch(() => undefined));
  }

  /** An error outside any test (global setup, worker crash) keeps the run failed. */
  runError(): void {
    this.unknownFailure = true;
  }

  async unblocks(): Promise<boolean> {
    if (this.unknownFailure || this.failures.length === 0) return false;
    const [quarantined, fingerprints] = await Promise.all([this.snapshot, Promise.all(this.failures)]);
    return quarantined !== undefined && fingerprints.every((value) => value !== undefined && quarantined.has(value));
  }
}
