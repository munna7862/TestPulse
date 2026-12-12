"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnnotationBodySchema, can, type OrgRole } from "@testpulse/shared";
import { useEffect, useId, useRef, useState } from "react";
import { ApiClientError } from "../lib/api-client";
import {
  createCaseAnnotation,
  deleteCaseAnnotation,
  editCaseAnnotation,
  listCaseAnnotations,
  type AnnotationItem,
  type AnnotationPage,
} from "../lib/annotations";
import { createMembersClient } from "../lib/members";
import { isRunAccessError } from "../lib/run-detail";
import { AnnotationComposer, type MentionPicker } from "./AnnotationComposer";
import { AnnotationFeedView, type AnnotationFeedState } from "./AnnotationFeedView";

type Props = { orgId: string; projectId: string; testCaseId: string; scope: string; role: OrgRole; deny: () => void };
const membersClient = createMembersClient();
const actionButton =
  "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
type Moderation = { kind: "edit"; id: string; body: string } | { kind: "delete"; id: string };

function canEdit(role: OrgRole, row: AnnotationItem) {
  return row.authoredByRequester && can(role, "annotation.editOwn");
}

function canDelete(role: OrgRole, row: AnnotationItem) {
  return canEdit(role, row) || can(role, "annotation.deleteAny");
}

export function CaseAnnotationPanel(props: Props) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const id = useId();
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="rounded-md border border-input bg-background px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          setOpened(true);
          setOpen((value) => !value);
        }}
      >
        {open ? "Close comments" : "Show comments"}
      </button>
      <div id={id} hidden={!open}>
        {opened && <TestCaseAnnotations {...props} />}
      </div>
    </div>
  );
}

export function TestCaseAnnotations({ orgId, projectId, testCaseId, scope, role, deny }: Props) {
  const client = useQueryClient();
  const prefix = ["test-case", scope, orgId, projectId, testCaseId, "annotations"] as const;
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors.at(-1) ?? null;
  const allowPost = can(role, "annotation.create");
  const [body, setBody] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState("");
  const [pendingBody, setPendingBody] = useState<string | null>(null);
  const [action, setAction] = useState<Moderation | null>(null);
  const [actionError, setActionError] = useState("");
  const [moderating, setModerating] = useState(false);
  const editId = useId();
  const write = useRef<AbortController | null>(null);
  useEffect(() => () => write.current?.abort(), []);
  const page = useQuery({
    queryKey: [...prefix, cursor],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return await listCaseAnnotations(projectId, testCaseId, cursor, signal);
      } catch (error) {
        // A disappearing cursor is not proof that the workspace was revoked.
        if (
          !signal.aborted &&
          isRunAccessError(error) &&
          !(cursor && error instanceof ApiClientError && error.status === 404)
        )
          deny();
        throw error;
      }
    },
  });
  const members = useQuery({
    queryKey: ["annotation-members", scope, orgId, projectId],
    enabled: allowPost && pickerOpen,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return await membersClient.listMembers(orgId, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const picker: MentionPicker = !pickerOpen
    ? { kind: "closed" }
    : members.isPending
      ? { kind: "loading" }
      : members.isError
        ? { kind: "error" }
        : { kind: "ready", members: members.data };

  async function post() {
    const parsed = AnnotationBodySchema.safeParse({ body, mentionUserIds: selected });
    if (!parsed.success || !allowPost || !page.isSuccess || write.current || action) return;
    const controller = new AbortController();
    write.current = controller;
    setError("");
    setPendingBody(parsed.data.body);
    try {
      const saved = await createCaseAnnotation(projectId, testCaseId, parsed.data, controller.signal);
      if (controller.signal.aborted) return;
      // Cancel a first-page request that could overwrite the committed server response.
      await client.cancelQueries({ queryKey: prefix });
      if (controller.signal.aborted) return;
      client.setQueryData<AnnotationPage>([...prefix, null], (previous) => {
        const rows = [saved, ...(previous?.data.filter((row) => row.id !== saved.id) ?? [])];
        const limit = previous?.meta.limit ?? 20;
        const first = rows.slice(0, limit);
        return {
          success: true,
          data: first,
          meta: {
            limit,
            cursor: rows.length > limit ? (first.at(-1)?.id ?? null) : (previous?.meta.cursor ?? null),
          },
        };
      });
      setCursors([null]);
      setBody("");
      setSelected([]);
      setPickerOpen(false);
      void client.invalidateQueries({ queryKey: prefix });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) deny();
      else {
        setError("Couldn’t post comment. Your draft is still here; check the feed before trying again.");
        setCursors([null]);
        void client.invalidateQueries({ queryKey: prefix });
      }
    } finally {
      if (!controller.signal.aborted) {
        write.current = null;
        setPendingBody(null);
      }
    }
  }

  async function moderate() {
    if (!action || !page.isSuccess || write.current) return;
    const row = page.data.data.find((item) => item.id === action.id);
    if (!row || (action.kind === "edit" ? !canEdit(role, row) : !canDelete(role, row))) return;
    const parsed = action.kind === "edit" ? AnnotationBodySchema.safeParse({ body: action.body }) : null;
    if (parsed && !parsed.success) return;
    const controller = new AbortController();
    write.current = controller;
    setModerating(true);
    setActionError("");
    try {
      const updated = parsed?.success
        ? await editCaseAnnotation(projectId, testCaseId, row.id, parsed.data, controller.signal)
        : await deleteCaseAnnotation(projectId, testCaseId, row.id, controller.signal).then(() => null);
      if (controller.signal.aborted) return;
      await client.cancelQueries({ queryKey: prefix });
      if (controller.signal.aborted) return;
      client.setQueryData<AnnotationPage>(
        [...prefix, cursor],
        (previous) =>
          previous && {
            ...previous,
            data: previous.data.flatMap((item) => (item.id === row.id ? (updated ? [updated] : []) : [item])),
          },
      );
      setAction(null);
      if (!updated) setCursors([null]);
      void client.invalidateQueries({ queryKey: prefix });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) deny();
      else {
        setActionError(
          action.kind === "edit"
            ? "Couldn’t save changes. Your draft is still here; check the comment before trying again."
            : "Couldn’t delete comment. Check the feed before trying again.",
        );
        void client.invalidateQueries({ queryKey: prefix });
      }
    } finally {
      if (!controller.signal.aborted) {
        write.current = null;
        setModerating(false);
      }
    }
  }

  function rowActions(row: AnnotationItem) {
    const editable = canEdit(role, row);
    const deletable = canDelete(role, row);
    if (!editable && !deletable) return null;
    const begin = (next: Moderation) => {
      if (write.current || action) return;
      setActionError("");
      setAction(next);
    };
    if (action?.id !== row.id) {
      return (
        <div className="flex flex-wrap gap-2">
          {editable && (
            <button
              type="button"
              className={actionButton}
              disabled={!!action || pendingBody !== null}
              onClick={() => begin({ kind: "edit", id: row.id, body: row.body })}
            >
              Edit comment
            </button>
          )}
          {deletable && (
            <button
              type="button"
              className={actionButton}
              disabled={!!action || pendingBody !== null}
              onClick={() => begin({ kind: "delete", id: row.id })}
            >
              Delete comment
            </button>
          )}
        </div>
      );
    }
    const editing = action.kind === "edit";
    if (editing ? !editable : !deletable) return null;
    const valid = !editing || AnnotationBodySchema.safeParse({ body: action.body }).success;
    return (
      <form
        className="space-y-2"
        aria-label={editing ? "Edit comment" : "Delete comment"}
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !moderating) void moderate();
        }}
      >
        {editing ? (
          <>
            <label htmlFor={editId} className="block text-sm font-medium">
              Edit comment
            </label>
            <textarea
              id={editId}
              className="min-h-20 w-full rounded-md border border-input bg-background p-2 text-sm"
              value={action.body}
              maxLength={5000}
              disabled={moderating}
              onChange={(event) => setAction({ ...action, body: event.target.value })}
            />
            <p className="text-xs text-muted-foreground">Existing teammate mentions are preserved.</p>
          </>
        ) : (
          <p className="text-sm">Remove this comment? This cannot be undone.</p>
        )}
        {actionError && (
          <p role="alert" className="text-sm text-destructive">
            {actionError}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={actionButton} disabled={!valid || moderating}>
            {moderating ? (editing ? "Saving…" : "Deleting…") : editing ? "Save changes" : "Confirm delete"}
          </button>
          <button type="button" className={actionButton} disabled={moderating} onClick={() => setAction(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  const state: AnnotationFeedState = page.isPending
    ? { kind: "loading" }
    : page.isError
      ? { kind: "error" }
      : {
          kind: "ready",
          rows: page.data.data,
          pageNumber: cursors.length,
          hasNext: page.data.meta.cursor !== null,
        };
  return (
    <AnnotationFeedView
      state={state}
      pendingBody={pendingBody}
      navigationDisabled={pendingBody !== null || action !== null}
      renderRowActions={rowActions}
      onRetry={() => {
        setAction(null);
        if (cursor) setCursors([null]);
        else void page.refetch();
      }}
      onPrevious={() => setCursors((current) => (current.length > 1 ? current.slice(0, -1) : current))}
      onNext={() => {
        if (!page.isSuccess) return;
        const next = page.data.meta.cursor;
        if (next && !cursors.includes(next)) setCursors((current) => [...current, next]);
      }}
    >
      {action && page.isSuccess && !page.data.data.some((row) => row.id === action.id) && (
        <p role="status" className="text-sm">
          This comment is no longer available.{" "}
          <button type="button" className={actionButton} onClick={() => setAction(null)}>
            Dismiss
          </button>
        </p>
      )}
      {allowPost && page.isSuccess && !action && (
        <AnnotationComposer
          body={body}
          selected={selected}
          pending={pendingBody !== null}
          error={error || undefined}
          picker={picker}
          onBodyChange={setBody}
          onSubmit={() => void post()}
          onTogglePicker={() => setPickerOpen((value) => !value)}
          onSelectionChange={setSelected}
          onRetryPicker={() => void members.refetch()}
        />
      )}
    </AnnotationFeedView>
  );
}
