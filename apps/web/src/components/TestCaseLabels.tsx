"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import { X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { addLabel, getProjectLabels, saveTestCaseLabels } from "../lib/test-case-detail";

interface TestCaseLabelsProps {
  projectId: string;
  testCaseId: string;
  labels: string[];
  canEdit: boolean;
  onSaved: (labels: string[]) => void;
}

/** The case's labels, with add and remove for members and up. Suggestions come from labels used in the project. */
export function TestCaseLabels({ projectId, testCaseId, labels, canEdit, onSaved }: TestCaseLabelsProps) {
  const inputId = useId();
  const listId = useId();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const suggestions = useQuery({
    queryKey: ["project-labels", projectId],
    queryFn: ({ signal }) => getProjectLabels(projectId, signal),
    enabled: canEdit,
    retry: false,
  });

  async function save(next: string[], message: string) {
    setSaving(true);
    setError("");
    setStatus("");
    try {
      onSaved(await saveTestCaseLabels(projectId, testCaseId, next));
      setStatus(message);
      void suggestions.refetch();
    } catch {
      setError("We couldn’t save the labels. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = addLabel(labels, draft);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    await save(result.labels, `Added “${result.labels.at(-1) ?? ""}”.`);
    setDraft("");
  }

  if (!canEdit) return <span className="break-all">{labels.join(", ") || "None"}</span>;

  return (
    <div className="space-y-2">
      {labels.length === 0 ? (
        <span className="text-muted-foreground">None</span>
      ) : (
        <ul className="flex flex-wrap gap-1.5" aria-label="Applied labels">
          {labels.map((label) => (
            <li
              key={label}
              className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"
            >
              <span className="break-all">{label}</span>
              <button
                type="button"
                disabled={saving}
                aria-label={`Remove label ${label}`}
                className="rounded-full p-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() =>
                  void save(
                    labels.filter((item) => item !== label),
                    `Removed “${label}”.`,
                  )
                }
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(event) => void handleAdd(event)} className="flex flex-wrap items-center gap-2" noValidate>
        <label htmlFor={inputId} className="sr-only">
          New label
        </label>
        <input
          id={inputId}
          list={listId}
          value={draft}
          maxLength={50}
          placeholder="Add a label"
          onChange={(event) => setDraft(event.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <datalist id={listId}>
          {(suggestions.data ?? [])
            .filter((label) => !labels.includes(label))
            .map((label) => (
              <option key={label} value={label} />
            ))}
        </datalist>
        <Button type="submit" variant="outline" size="sm" disabled={saving || draft.trim() === ""}>
          Add label
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <p role="status" className="text-xs text-muted-foreground empty:hidden">
        {status}
      </p>
    </div>
  );
}
