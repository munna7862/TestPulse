"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import { useId, useState } from "react";
import { listCaseAnnotations } from "../lib/annotations";
import { ApiClientError } from "../lib/api-client";
import { isRunAccessError } from "../lib/run-detail";
import { AnnotationFeedView, type AnnotationFeedState } from "./AnnotationFeedView";

type Props = { projectId: string; testCaseId: string; quarantineId: string; deny: () => void };

export function QuarantineCaseComments(props: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {open ? "Close test case comments" : "Show test case comments"}
      </Button>
      <div id={id} hidden={!open}>
        {open && <CommentPages {...props} />}
      </div>
    </div>
  );
}

function CommentPages({ projectId, testCaseId, quarantineId, deny }: Props) {
  const scope = useId();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors.at(-1) ?? null;
  const page = useQuery({
    queryKey: ["quarantine-case-comments", scope, projectId, quarantineId, testCaseId, cursor],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        return await listCaseAnnotations(projectId, testCaseId, cursor, signal);
      } catch (error) {
        // Cursor 404 and tenant/case 404 use the same response. Recheck the first page before
        // keeping record context visible; a stale cursor alone must not revoke access.
        if (!signal.aborted && cursor && error instanceof ApiClientError && error.status === 404) {
          try {
            await listCaseAnnotations(projectId, testCaseId, null, signal);
          } catch (firstError) {
            if (!signal.aborted && isRunAccessError(firstError)) deny();
          }
        } else if (!signal.aborted && isRunAccessError(error)) {
          deny();
        }
        throw error;
      }
    },
  });
  const next = page.isSuccess ? page.data.meta.cursor : null;
  const hasNext = Boolean(next && !cursors.includes(next));
  const state: AnnotationFeedState = page.isPending
    ? { kind: "loading" }
    : page.isError
      ? { kind: "error" }
      : { kind: "ready", rows: page.data.data, pageNumber: cursors.length, hasNext };
  return (
    <AnnotationFeedView
      state={state}
      onRetry={() => {
        if (cursor) setCursors([null]);
        else void page.refetch();
      }}
      onPrevious={() => setCursors((current) => (current.length > 1 ? current.slice(0, -1) : current))}
      onNext={() => {
        if (next) setCursors((current) => (current.includes(next) ? current : [...current, next]));
      }}
    >
      <p className="text-sm text-muted-foreground">
        These comments belong to the test case, not this quarantine record. Open the test case to add or manage
        comments.
      </p>
    </AnnotationFeedView>
  );
}
