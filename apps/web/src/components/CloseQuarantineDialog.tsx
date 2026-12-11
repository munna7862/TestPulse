"use client";

import { ChangeQuarantineBodySchema, decideQuarantineTransition } from "@testpulse/shared";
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
import { isRunAccessError } from "../lib/run-detail";
import { changeCaseQuarantine } from "../lib/test-case-detail";

type Outcome = "RESOLVED" | "DISMISSED";
type Props = {
  projectId: string;
  testCaseId: string;
  quarantineId: string;
  status: "ACTIVE" | "INVESTIGATING";
  deny: () => void;
  notify: (message: string) => void;
  focusPanel: () => void;
  refresh: () => Promise<void>;
};

export function CloseQuarantineDialog({
  projectId,
  testCaseId,
  quarantineId,
  status,
  deny,
  notify,
  focusPanel,
  refresh,
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>("RESOLVED");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const firstChoice = useRef<HTMLInputElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const panelFocus = useRef(false);
  const resolve = outcome === "RESOLVED";

  useEffect(() => () => request.current?.abort(), []);

  function select(next: Outcome) {
    setOutcome(next);
    setNote("");
    setInvalid(false);
    setError("");
  }

  function changeOpen(next: boolean) {
    if (request.current) return;
    if (next) panelFocus.current = false;
    else select("RESOLVED");
    setOpen(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const decision = decideQuarantineTransition(status, outcome, note);
    const parsed = ChangeQuarantineBodySchema.safeParse({ status: outcome, note });
    if (!decision.ok || !parsed.success) {
      setInvalid(true);
      setError(
        resolve
          ? "Enter a resolution note between 1 and 1,000 characters."
          : "Enter a dismissal reason between 1 and 1,000 characters.",
      );
      noteField.current?.focus();
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setInvalid(false);
    setError("");
    notify("");
    const finish = async (message: string) => {
      panelFocus.current = true;
      setOpen(false);
      notify(message);
      await refresh();
      if (!controller.signal.aborted) select("RESOLVED");
    };
    try {
      const record = await changeCaseQuarantine(projectId, testCaseId, quarantineId, parsed.data, controller.signal);
      if (controller.signal.aborted) return;
      if (record.status !== outcome) throw new Error("Unexpected close status");
      await finish(resolve ? "Quarantine resolved." : "Quarantine dismissed.");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) deny();
      else if (error instanceof ApiClientError && error.status === 409 && error.error.code === "CONFLICT") {
        await finish("This quarantine changed. Check its current status before trying again.");
      } else setError("Couldn’t close the quarantine. Try again.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={saving}>
          Close quarantine
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-dvh overflow-y-auto"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          firstChoice.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (panelFocus.current) {
            event.preventDefault();
            focusPanel();
          }
        }}
      >
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>Close quarantine</DialogTitle>
            <DialogDescription>
              Resolve a fixed issue or dismiss a quarantine that is no longer needed. The record stays in the audit
              history.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={saving} className="space-y-1">
            <legend className="text-sm font-medium">Outcome</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" ref={firstChoice} name={id} checked={resolve} onChange={() => select("RESOLVED")} />
              Resolve
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name={id} checked={!resolve} onChange={() => select("DISMISSED")} />
              Dismiss
            </label>
          </fieldset>
          <label htmlFor={`${id}-note`} className="block text-sm font-medium">
            {resolve ? "Resolution note" : "Dismissal reason"}
          </label>
          <textarea
            id={`${id}-note`}
            ref={noteField}
            rows={3}
            value={note}
            maxLength={1000}
            disabled={saving}
            aria-required="true"
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            onChange={(event) => {
              setNote(event.target.value);
              if (invalid) {
                setInvalid(false);
                setError("");
              }
            }}
          />
          {error && (
            <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => changeOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : resolve ? "Resolve quarantine" : "Dismiss quarantine"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
