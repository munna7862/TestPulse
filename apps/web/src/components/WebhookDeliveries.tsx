"use client";

import { useEffect, useState } from "react";
import type { Webhook, WebhookDelivery } from "@testpulse/shared";
import { Button, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@testpulse/ui";
import { describeDelivery, formatWebhookError, webhooksClient } from "@/lib/webhooks";

interface WebhookDeliveriesProps {
  projectId: string;
  webhook: Webhook;
  /** Changes when a test event is sent, so the log loads again. */
  refreshKey: number;
}

interface LogState {
  key: string;
  rows: WebhookDelivery[];
  error: string | null;
}

/** The latest deliveries for one webhook, with a way to send a finished one again. */
export function WebhookDeliveries({ projectId, webhook, refreshKey }: WebhookDeliveriesProps) {
  const [reloadTick, setReloadTick] = useState(0);
  const fetchKey = `${webhook.id}:${refreshKey}:${reloadTick}`;
  const [log, setLog] = useState<LogState>({ key: "", rows: [], error: null });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    webhooksClient
      .listDeliveries(projectId, webhook.id, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setLog({ key: fetchKey, rows, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLog({ key: fetchKey, rows: [], error: formatWebhookError(error, "We couldn’t load the delivery log.") });
      });
    return () => controller.abort();
  }, [projectId, webhook.id, fetchKey]);

  async function redeliver(delivery: WebhookDelivery) {
    setBusyId(delivery.id);
    setActionError(null);
    try {
      const updated = await webhooksClient.redeliver(projectId, webhook.id, delivery.id);
      setLog((prev) => ({ ...prev, rows: prev.rows.map((row) => (row.id === updated.id ? updated : row)) }));
    } catch (error) {
      setActionError(formatWebhookError(error, "We couldn’t send this delivery again."));
    } finally {
      setBusyId(null);
    }
  }

  const heading = <h3 className="text-sm font-semibold text-foreground">Recent deliveries</h3>;

  if (log.key !== fetchKey) {
    return (
      <div className="space-y-2">
        {heading}
        <div role="status" aria-label="Loading deliveries" className="space-y-2">
          <Skeleton className="h-8 w-full" />
        </div>
      </div>
    );
  }

  if (log.error) {
    return (
      <div className="space-y-2">
        {heading}
        <div role="alert" className="flex items-center justify-between gap-3 text-sm text-foreground">
          <span>{log.error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {heading}
      {actionError && (
        <p role="alert" className="text-sm text-foreground">
          {actionError}
        </p>
      )}
      {log.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing sent yet. Send a test event to check the endpoint.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Event</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {log.rows.map((delivery) => (
              <TableRow key={delivery.id}>
                <TableCell className="font-mono text-xs">{delivery.eventType}</TableCell>
                <TableCell className="text-muted-foreground">{describeDelivery(delivery)}</TableCell>
                <TableCell className="text-muted-foreground">
                  {new Date(delivery.createdAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
                </TableCell>
                <TableCell className="text-right">
                  {delivery.status !== "PENDING" && webhook.active ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyId === delivery.id}
                      aria-label={`Send ${delivery.eventType} again`}
                      onClick={() => void redeliver(delivery)}
                    >
                      Send again
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
