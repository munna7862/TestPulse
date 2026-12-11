"use client";

import { Button } from "@testpulse/ui";
import { useEffect, useId, useRef, useState } from "react";
import { ApiClientError } from "../lib/api-client";
import { fetchQuarantineCsv, type QuarantineFilters } from "../lib/quarantines";
import { isRunAccessError } from "../lib/run-detail";

type Props = { projectId: string; filters: QuarantineFilters; deny: () => void };
type DownloadState = "idle" | "pending" | "downloaded" | "too-large" | "error";

function saveCsv(file: Blob) {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = "quarantines.csv";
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

export function QuarantineCsvDownload({ projectId, filters, deny }: Props) {
  const hint = useId();
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<DownloadState>("idle");
  useEffect(() => () => active.current?.abort(), []);

  async function download() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState("pending");
    try {
      const file = await fetchQuarantineCsv(projectId, filters, controller.signal);
      if (controller.signal.aborted) return;
      saveCsv(file);
      setState("downloaded");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) {
        deny();
        return;
      }
      setState(error instanceof ApiClientError && error.status === 413 ? "too-large" : "error");
    } finally {
      active.current = null;
    }
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-describedby={hint}
        disabled={state === "pending"}
        onClick={() => void download()}
      >
        Download quarantine CSV
      </Button>
      <p id={hint} className="text-sm text-muted-foreground">
        {filters.status
          ? "Exports all rows matching the filters, not just the current page."
          : "Without a status filter, the CSV includes open and closed quarantines."}
      </p>
      {state === "pending" && (
        <p role="status" className="text-sm">
          Preparing CSV…
        </p>
      )}
      {state === "downloaded" && (
        <p role="status" className="text-sm">
          CSV download started.
        </p>
      )}
      {(state === "error" || state === "too-large") && (
        <p role="alert" className="text-sm text-destructive">
          {state === "too-large"
            ? "Too many quarantines to export. Narrow the filters and try again."
            : "Couldn’t download the quarantine CSV. Try again."}
        </p>
      )}
    </div>
  );
}
