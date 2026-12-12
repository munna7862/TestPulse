import React, { useId } from "react";
import type { AnnotationItem } from "../lib/annotations";
import { AnnotationText } from "./AnnotationText";

export type AnnotationFeedState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; rows: readonly AnnotationItem[]; pageNumber: number; hasNext: boolean };

type Props = {
  state: AnnotationFeedState;
  onRetry: () => void;
  onPrevious: () => void;
  onNext: () => void;
};

const button =
  "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

/** Query scope, access-denial and action state belong to the caller. No cached rows on loading or error. */
export function AnnotationFeedView({ state, onRetry, onPrevious, onNext }: Props) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4">
      <h2 id={heading} className="text-lg font-semibold">
        Comments
      </h2>
      {state.kind === "loading" && (
        <p role="status" className="text-sm">
          Loading comments…
        </p>
      )}
      {state.kind === "error" && (
        <div className="space-y-2">
          <p role="alert" className="text-sm">
            Couldn’t load comments.
          </p>
          <button className={button} type="button" onClick={onRetry}>
            Retry comments
          </button>
        </div>
      )}
      {state.kind === "ready" && (
        <>
          {state.rows.length === 0 ? (
            <p role="status" className="text-sm text-muted-foreground">
              No comments yet.
            </p>
          ) : (
            <ol aria-label="Comments, newest first" className="space-y-3">
              {state.rows.map((row) => (
                <li key={row.id} className="min-w-0 space-y-2 rounded-md border border-border p-3">
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    <span className="font-medium text-foreground">{row.authorName ?? "Former member"}</span>
                    {row.authoredByRequester && <span>(You)</span>}
                    <Timestamp value={row.createdAt} />
                    {row.editedAt && (
                      <span>
                        Edited <Timestamp value={row.editedAt} />
                      </span>
                    )}
                  </div>
                  <AnnotationText body={row.body} />
                </li>
              ))}
            </ol>
          )}
          {(state.pageNumber > 1 || state.hasNext) && (
            <nav aria-label="Comment pages" className="flex flex-wrap items-center gap-2">
              <button type="button" className={button} disabled={state.pageNumber <= 1} onClick={onPrevious}>
                Previous page
              </button>
              <span role="status" className="text-sm">
                Page {state.pageNumber}
              </span>
              <button type="button" className={button} disabled={!state.hasNext} onClick={onNext}>
                Next page
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
