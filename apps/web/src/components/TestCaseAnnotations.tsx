"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnnotationBodySchema, can, type OrgRole } from "@testpulse/shared";
import { useEffect, useId, useRef, useState } from "react";
import { ApiClientError } from "../lib/api-client";
import { createCaseAnnotation, listCaseAnnotations, type AnnotationPage } from "../lib/annotations";
import { createMembersClient } from "../lib/members";
import { isRunAccessError } from "../lib/run-detail";
import { AnnotationComposer, type MentionPicker } from "./AnnotationComposer";
import { AnnotationFeedView, type AnnotationFeedState } from "./AnnotationFeedView";

type Props = { orgId: string; projectId: string; testCaseId: string; scope: string; role: OrgRole; deny: () => void };
const membersClient = createMembersClient();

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
    if (!parsed.success || !allowPost || !page.isSuccess || write.current) return;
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
      navigationDisabled={pendingBody !== null}
      onRetry={() => {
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
      {allowPost && page.isSuccess && (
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
