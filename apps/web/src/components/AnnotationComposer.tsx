import React, { useId } from "react";
import { AnnotationBodySchema, type OrgMember } from "@testpulse/shared";

export type MentionPicker =
  { kind: "closed" } | { kind: "loading" } | { kind: "error" } | { kind: "ready"; members: readonly OrgMember[] };

type Props = {
  body: string;
  selected: readonly string[];
  pending: boolean;
  error?: string;
  picker: MentionPicker;
  onBodyChange: (value: string) => void;
  onSubmit: () => void;
  onTogglePicker: () => void;
  onSelectionChange: (ids: string[]) => void;
  onRetryPicker?: () => void;
};

const button =
  "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export function AnnotationComposer({
  body,
  selected,
  pending,
  error,
  picker,
  onBodyChange,
  onSubmit,
  onTogglePicker,
  onSelectionChange,
  onRetryPicker,
}: Props) {
  const id = useId();
  const valid = AnnotationBodySchema.safeParse({ body, mentionUserIds: selected }).success;
  const open = picker.kind !== "closed";
  return (
    <form
      className="space-y-2 rounded-md border border-border p-3"
      aria-label="Write a comment"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !pending) onSubmit();
      }}
    >
      <label htmlFor={`${id}-body`} className="block text-sm font-medium">
        Comment
      </label>
      <textarea
        id={`${id}-body`}
        className="min-h-20 w-full rounded-md border border-input bg-background p-2 text-sm"
        value={body}
        maxLength={5000}
        disabled={pending}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onBodyChange(event.target.value)}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {body.length}/5000. Supports **bold**, *italic* and inline code.
      </p>
      <button
        type="button"
        className={button}
        aria-expanded={open}
        aria-controls={`${id}-mentions`}
        disabled={pending}
        onClick={onTogglePicker}
      >
        Mention teammates{selected.length ? ` (${selected.length})` : ""}
      </button>
      <div id={`${id}-mentions`} hidden={!open}>
        {picker.kind === "loading" && (
          <p role="status" className="text-sm">
            Loading teammates…
          </p>
        )}
        {picker.kind === "error" && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Couldn’t load teammates.
            <button type="button" className={button} onClick={onRetryPicker}>
              Retry teammates
            </button>
          </p>
        )}
        {picker.kind === "ready" && (
          <fieldset className="max-h-48 space-y-1 overflow-y-auto rounded border border-border p-2" disabled={pending}>
            <legend className="text-xs">Select up to 20 teammates to mention</legend>
            {picker.members.length === 0 && <p className="text-sm">No teammates available.</p>}
            {picker.members.map((member) => {
              const checked = selected.includes(member.userId);
              return (
                <label key={member.userId} className="flex items-start gap-2 text-sm [overflow-wrap:anywhere]">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && selected.length >= 20}
                    onChange={() =>
                      onSelectionChange(
                        checked ? selected.filter((id) => id !== member.userId) : [...selected, member.userId],
                      )
                    }
                  />
                  <span>
                    {member.name || member.email}{" "}
                    {member.name && <span className="text-muted-foreground">({member.email})</span>}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <button type="submit" className={button} disabled={!valid || pending}>
        {pending ? "Posting…" : "Post comment"}
      </button>
    </form>
  );
}
