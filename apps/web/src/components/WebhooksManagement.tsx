"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Webhook, WEBHOOK_EVENT_TYPES, type WebhookEventType } from "@testpulse/shared";
import { Plus, ShieldAlert, Webhook as WebhookIcon } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  CodeBlock,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Skeleton,
} from "@testpulse/ui";
import { WebhookDeliveries } from "@/components/WebhookDeliveries";
import {
  buildSignatureSnippet,
  canManageWebhooks,
  formatWebhookError,
  validateWebhookUrl,
  WEBHOOK_EVENT_LABELS,
  webhooksClient,
} from "@/lib/webhooks";
import { useWorkspace } from "@/providers/WorkspaceProvider";

interface ListState {
  key: string;
  rows: Webhook[];
  error: string | null;
}

type Confirm = { kind: "rotate" | "delete"; webhook: Webhook };

export function WebhooksManagement() {
  const { activeOrg, activeProject, orgsStatus, projectsStatus } = useWorkspace();
  const canManage = activeOrg ? canManageWebhooks(activeOrg.role) : false;
  const projectId = activeProject && canManage ? activeProject.id : "";
  const [reloadTick, setReloadTick] = useState(0);
  const fetchKey = projectId ? `${projectId}:${reloadTick}` : "";
  const [list, setList] = useState<ListState>({ key: "", rows: [], error: null });
  const projectRef = useRef(projectId);

  const [createOpen, setCreateOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<WebhookEventType[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [secret, setSecret] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [openLogId, setOpenLogId] = useState<string | null>(null);
  const [logRefresh, setLogRefresh] = useState(0);

  useEffect(() => {
    projectRef.current = projectId;
  }, [projectId]);

  useEffect(() => {
    if (!projectId || !fetchKey) return;
    const controller = new AbortController();
    webhooksClient
      .list(projectId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setList({ key: fetchKey, rows, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setList({ key: fetchKey, rows: [], error: formatWebhookError(error, "We couldn’t load your webhooks.") });
      });
    return () => controller.abort();
  }, [projectId, fetchKey]);

  function replaceRow(row: Webhook) {
    setList((prev) => ({ ...prev, rows: prev.rows.map((item) => (item.id === row.id ? row : item)) }));
  }

  async function runRowAction(action: () => Promise<void>, fallback: string) {
    const target = projectId;
    setRowError(null);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      if (projectRef.current === target) setRowError(formatWebhookError(error, fallback));
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const urlError = validateWebhookUrl(url);
    if (urlError || events.length === 0) {
      setFormError(urlError ?? "Choose at least one event.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const ordered = WEBHOOK_EVENT_TYPES.filter((type) => events.includes(type));
      const { secret: created, ...row } = await webhooksClient.create(projectId, {
        url: url.trim(),
        events: ordered,
        active: true,
      });
      setList((prev) => ({ ...prev, rows: [...prev.rows, row] }));
      setCreateOpen(false);
      setUrl("");
      setEvents([]);
      setSecret(created);
    } catch (error) {
      setFormError(formatWebhookError(error, "We couldn’t add this webhook."));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirm() {
    if (!confirm) return;
    const { kind, webhook } = confirm;
    setBusy(true);
    setConfirmError(null);
    try {
      if (kind === "delete") {
        await webhooksClient.remove(projectId, webhook.id);
        setList((prev) => ({ ...prev, rows: prev.rows.filter((item) => item.id !== webhook.id) }));
      } else {
        setSecret(await webhooksClient.rotateSecret(projectId, webhook.id));
      }
      setConfirm(null);
    } catch (error) {
      setConfirmError(formatWebhookError(error, "That didn’t work. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <div className="space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Webhooks</h1>
      <p className="text-sm text-muted-foreground">
        Send signed events to your own services when runs and quarantines change.
      </p>
    </div>
  );

  if (orgsStatus === "loading" || projectsStatus === "loading") {
    return (
      <div className="space-y-6">
        {header}
        <Skeleton className="h-24 w-full" role="status" aria-label="Loading workspace" />
      </div>
    );
  }

  if (!activeOrg || !activeProject) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          icon={WebhookIcon}
          title="Select a project first"
          description="Pick a project in the workspace switcher to manage its webhooks."
        />
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="space-y-6">
        {header}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <ShieldAlert className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              <span>Project webhooks</span>
            </CardTitle>
            <CardDescription>Only organization owners and admins can manage webhooks.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const loading = list.key !== fetchKey;

  return (
    <div className="space-y-6">
      {header}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <CardTitle>Project webhooks</CardTitle>
            <CardDescription>
              Endpoints for <span className="font-medium text-foreground">{activeProject.name}</span>. Each one gets its
              own signing secret.
            </CardDescription>
          </div>
          <Button
            type="button"
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            <span>Add webhook</span>
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <p role="status" className="text-sm text-foreground empty:hidden">
            {notice}
          </p>
          {rowError && (
            <p role="alert" className="text-sm text-foreground">
              {rowError}
            </p>
          )}
          {loading ? (
            <Skeleton className="h-16 w-full" role="status" aria-label="Loading webhooks" />
          ) : list.error ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-sm text-foreground">
              <span>{list.error}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
                Try again
              </Button>
            </div>
          ) : list.rows.length === 0 ? (
            <EmptyState
              icon={WebhookIcon}
              title="No webhooks yet"
              description="Add an HTTPS endpoint to hear about failed runs, flaky tests and quarantines."
            />
          ) : (
            <ul className="divide-y divide-border">
              {list.rows.map((webhook) => (
                <li key={webhook.id} className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="flex items-center gap-2">
                        <code className="truncate font-mono text-sm text-foreground">{webhook.url}</code>
                        <Badge variant={webhook.active ? "default" : "secondary"}>
                          {webhook.active ? "On" : "Off"}
                        </Badge>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {webhook.events.map((type) => WEBHOOK_EVENT_LABELS[type]).join(", ")}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`${webhook.active ? "Turn off" : "Turn on"} ${webhook.url}`}
                        onClick={() =>
                          void runRowAction(async () => {
                            replaceRow(await webhooksClient.update(projectId, webhook.id, { active: !webhook.active }));
                          }, "We couldn’t change this webhook.")
                        }
                      >
                        {webhook.active ? "Turn off" : "Turn on"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!webhook.active}
                        aria-label={`Send a test event to ${webhook.url}`}
                        onClick={() =>
                          void runRowAction(async () => {
                            await webhooksClient.sendTest(projectId, webhook.id);
                            setNotice("Test event queued. It shows in the delivery log once sent.");
                            setOpenLogId(webhook.id);
                            setLogRefresh((tick) => tick + 1);
                          }, "We couldn’t send a test event.")
                        }
                      >
                        Send test
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-expanded={openLogId === webhook.id}
                        aria-label={`Delivery log for ${webhook.url}`}
                        onClick={() => setOpenLogId((id) => (id === webhook.id ? null : webhook.id))}
                      >
                        Deliveries
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`Rotate the secret for ${webhook.url}`}
                        onClick={() => setConfirm({ kind: "rotate", webhook })}
                      >
                        Rotate secret
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`Delete ${webhook.url}`}
                        onClick={() => setConfirm({ kind: "delete", webhook })}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                  {openLogId === webhook.id && (
                    <WebhookDeliveries projectId={projectId} webhook={webhook} refreshKey={logRefresh} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={(open) => !saving && setCreateOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a webhook</DialogTitle>
            <DialogDescription>
              TestPulse sends a signed POST request to this URL for each event you choose.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleCreate(event)} className="space-y-4" noValidate>
            <Input
              label="Endpoint URL"
              type="url"
              placeholder="https://example.com/testpulse"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">Events</legend>
              {WEBHOOK_EVENT_TYPES.map((type) => (
                <Checkbox
                  key={type}
                  label={WEBHOOK_EVENT_LABELS[type]}
                  checked={events.includes(type)}
                  onCheckedChange={(checked) =>
                    setEvents((prev) => (checked === true ? [...prev, type] : prev.filter((item) => item !== type)))
                  }
                />
              ))}
            </fieldset>
            {formError && (
              <p role="alert" className="text-sm text-foreground">
                {formError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Adding..." : "Add webhook"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={secret !== null} onOpenChange={(open) => !open && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Copy your signing secret</DialogTitle>
            <DialogDescription>
              This is the only time it is shown. Store it with your service’s other secrets.
            </DialogDescription>
          </DialogHeader>
          <CodeBlock language="secret" code={secret ?? ""} />
          <p className="text-sm text-muted-foreground">Check each request’s signature before you trust it:</p>
          <CodeBlock language="js" code={buildSignatureSnippet()} />
          <DialogFooter>
            <Button type="button" onClick={() => setSecret(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && !busy && setConfirm(null)}>
        <DialogContent role="alertdialog">
          <DialogHeader>
            <DialogTitle>{confirm?.kind === "delete" ? "Delete webhook" : "Rotate signing secret"}</DialogTitle>
            <DialogDescription>
              {confirm?.kind === "delete"
                ? "TestPulse stops sending events to this URL and removes its delivery log. This cannot be undone."
                : "The old secret stops working at once, so update your service right after you copy the new one."}
            </DialogDescription>
          </DialogHeader>
          {confirmError && (
            <p role="alert" className="text-sm text-foreground">
              {confirmError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void handleConfirm()}>
              {confirm?.kind === "delete" ? "Delete webhook" : "Rotate secret"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
