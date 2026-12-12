"use client";

import type { AnalyticsExportView } from "@testpulse/shared";
import { Button } from "@testpulse/ui";
import { useEffect, useId, useRef, useState } from "react";
import { ApiClientError } from "../lib/api-client";
import {
  type AnalyticsExportFile,
  type AnalyticsExportFormat,
  type AnalyticsWindow,
  fetchAnalyticsExport,
} from "../lib/analytics";
import { isRunAccessError } from "../lib/run-detail";

type Props = { projectId: string; span: AnalyticsWindow; branch: string };
type DownloadState = "idle" | "pending" | "downloaded" | "too-large" | "denied" | "error";

const CHOICES: { view: AnalyticsExportView; format: AnalyticsExportFormat; label: string }[] = [
  { view: "daily", format: "csv", label: "Daily totals (CSV)" },
  { view: "daily", format: "json", label: "Daily totals (JSON)" },
  { view: "test-cases", format: "csv", label: "Per test, per day (CSV)" },
  { view: "test-cases", format: "json", label: "Per test, per day (JSON)" },
];

function save({ blob, filename }: AnalyticsExportFile) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.hidden = true;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Allow the browser's download task to consume the object URL first.
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
}

/** Downloads the range (and, for daily totals, the branch) the page is showing. */
export function AnalyticsExport({ projectId, span, branch }: Props) {
  const hint = useId();
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<DownloadState>("idle");
  useEffect(() => () => active.current?.abort(), []);

  async function download(view: AnalyticsExportView, format: AnalyticsExportFormat) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState("pending");
    try {
      const file = await fetchAnalyticsExport(projectId, span, view, format, branch, controller.signal);
      if (controller.signal.aborted) return;
      save(file);
      setState("downloaded");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) setState("denied");
      else setState(error instanceof ApiClientError && error.status === 413 ? "too-large" : "error");
    } finally {
      active.current = null;
    }
  }

  return (
    <div className="space-y-2">
      <div role="group" aria-label="Export format" aria-describedby={hint} className="flex flex-wrap gap-2">
        {CHOICES.map(({ view, format, label }) => (
          <Button
            key={`${view}-${format}`}
            type="button"
            size="sm"
            variant="outline"
            disabled={state === "pending"}
            onClick={() => void download(view, format)}
          >
            {label}
          </Button>
        ))}
      </div>
      <p id={hint} className="text-sm text-muted-foreground">
        Exports {span.from} to {span.to} (UTC). Daily totals follow the branch filter
        {branch.trim() ? ` (${branch.trim()})` : " (all branches)"}; the per-test export covers all branches. Up to
        100,000 rows per file.
      </p>
      {state === "pending" && (
        <p role="status" className="text-sm">
          Preparing the export…
        </p>
      )}
      {state === "downloaded" && (
        <p role="status" className="text-sm">
          Download started.
        </p>
      )}
      {(state === "error" || state === "too-large" || state === "denied") && (
        <p role="alert" className="text-sm text-destructive">
          {state === "too-large"
            ? "This export has more than 100,000 rows. Pick a shorter range and try again."
            : state === "denied"
              ? "You no longer have access to this project's analytics."
              : "Couldn’t download the export. Try again."}
        </p>
      )}
    </div>
  );
}
