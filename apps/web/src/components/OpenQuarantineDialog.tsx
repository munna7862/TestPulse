"use client";

import { useQuery } from "@tanstack/react-query";
import { can, CreateQuarantineBodySchema } from "@testpulse/shared";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@testpulse/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { ApiClientError } from "../lib/api-client";
import { createMembersClient } from "../lib/members";
import { isRunAccessError } from "../lib/run-detail";
import { openCaseQuarantine } from "../lib/test-case-detail";

const membersClient = createMembersClient();
const fieldClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

type Opened = Awaited<ReturnType<typeof openCaseQuarantine>>;

type Props = {
  available: boolean;
  orgId: string;
  projectId: string;
  testCaseId: string;
  scope: string;
  deny: () => void;
  focusPanel: () => void;
  onOutcome: (message: string, created?: Opened) => void;
};

export function OpenQuarantineDialog({
  available,
  orgId,
  projectId,
  testCaseId,
  scope,
  deny,
  focusPanel,
  onOutcome,
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [assignee, setAssignee] = useState("");
  const [error, setError] = useState("");
  const [reasonInvalid, setReasonInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const focusAfterOutcome = useRef(false);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  const members = useQuery({
    queryKey: ["test-case", scope, "quarantine-assignees", orgId, projectId],
    enabled: open,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return (await membersClient.listMembers(orgId, signal)).filter(({ role }) => can(role, "quarantine.create"));
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });

  function changeOpen(next: boolean) {
    if (!next && request.current) return;
    if (next) focusAfterOutcome.current = false;
    else {
      setReason("");
      setAssignee("");
      setError("");
      setReasonInvalid(false);
    }
    setOpen(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || !available) return;
    const parsed = CreateQuarantineBodySchema.safeParse({ reason, ...(assignee ? { assigneeId: assignee } : {}) });
    if (!parsed.success) {
      setReasonInvalid(!reason.trim() || reason.trim().length > 1000);
      setError(
        !reason.trim() || reason.trim().length > 1000
          ? "Enter a reason between 1 and 1,000 characters."
          : "Choose an eligible assignee or leave the test unassigned.",
      );
      if (!reason.trim() || reason.trim().length > 1000) reasonField.current?.focus();
      return;
    }
    if (assignee && (members.isError || !members.data?.some((member) => member.userId === assignee))) {
      setError("Choose an eligible assignee or leave the test unassigned.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError("");
    setReasonInvalid(false);
    const finish = (message: string, created?: Opened) => {
      focusAfterOutcome.current = true;
      request.current = null;
      changeOpen(false);
      onOutcome(message, created);
    };
    try {
      const record = await openCaseQuarantine(projectId, testCaseId, parsed.data, controller.signal);
      if (!controller.signal.aborted) finish("Quarantine opened.", record);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) {
        deny();
      } else if (error instanceof ApiClientError && error.status === 409 && error.error.code === "CONFLICT") {
        finish("This test already has an open quarantine.");
      } else if (error instanceof ApiClientError && error.status === 400 && assignee) {
        setAssignee("");
        void members.refetch();
        setError("That assignee may no longer be eligible. Select another or leave it unassigned.");
      } else {
        setError("Couldn’t open quarantine. Try again.");
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {available && (
        <DialogTrigger asChild>
          <Button type="button" size="sm" variant="outline">
            Quarantine test
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        className="max-h-dvh overflow-y-auto"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          reasonField.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!focusAfterOutcome.current && available) return;
          event.preventDefault();
          focusPanel();
        }}
      >
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Quarantine test</DialogTitle>
            <DialogDescription>
              Record why this test needs investigation. You can assign it now or leave it unassigned.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor={`${id}-reason`} className="block text-sm font-medium">
              Reason
            </label>
            <textarea
              ref={reasonField}
              id={`${id}-reason`}
              className={fieldClass}
              rows={3}
              value={reason}
              maxLength={1000}
              disabled={saving}
              aria-required="true"
              aria-invalid={reasonInvalid}
              aria-describedby={reasonInvalid ? `${id}-error` : undefined}
              onChange={(event) => {
                setReason(event.target.value);
                if (reasonInvalid) {
                  setReasonInvalid(false);
                  setError("");
                }
              }}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-assignee`} className="block text-sm font-medium">
              Assignee (optional)
            </label>
            <select
              id={`${id}-assignee`}
              value={assignee}
              onChange={(event) => setAssignee(event.target.value)}
              className={fieldClass}
              disabled={saving || members.isPending || members.isError}
            >
              <option value="">Unassigned</option>
              {!members.isError &&
                members.data?.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name || member.email}
                  </option>
                ))}
            </select>
            {members.isPending && (
              <p role="status" className="text-sm text-muted-foreground">
                Loading assignees…
              </p>
            )}
            {members.isError && (
              <>
                <p className="text-sm text-muted-foreground">Couldn’t load assignees.</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void members.refetch()}
                >
                  Retry assignees
                </Button>
              </>
            )}
          </div>
          {error && (
            <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {!available && (
            <p role="status" className="text-sm">
              This test already has an open quarantine.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => changeOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !available}>
              {saving ? "Opening…" : "Open quarantine"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
