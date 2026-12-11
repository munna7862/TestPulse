"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { createMembersClient } from "../lib/members";
import {
  quarantineGroups,
  quarantineViewPath,
  readQuarantineView,
  type QuarantineViewOptions,
} from "../lib/quarantines";
import { isRunAccessError } from "../lib/run-detail";
import { quarantineStatusLabels } from "./quarantine-labels";

const memberClient = createMembersClient();
const field =
  "w-full rounded-md border border-input bg-background px-2 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const link = "font-medium text-primary-link hover:underline";

export function QuarantineViewFilters({
  orgId,
  projectId,
  scope,
  base,
  options,
  deny,
}: {
  orgId: string;
  projectId: string;
  scope: string;
  base: string;
  options: QuarantineViewOptions;
  deny: () => void;
}) {
  const id = useId();
  const router = useRouter();
  const members = useQuery({
    queryKey: ["quarantine-filter-members", scope, orgId, projectId],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        return await memberClient.listMembers(orgId, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const [selectedAssignee, setSelectedAssignee] = useState(options.assigneeId ?? "");
  const showFallback =
    selectedAssignee &&
    selectedAssignee !== "unassigned" &&
    (members.isError || !members.data?.some(({ userId }) => userId === selectedAssignee));

  return (
    <>
      <nav aria-label="Quarantine views" className="flex flex-wrap gap-4 text-sm">
        <Link
          href={quarantineViewPath(base, { ...options, view: "open" })}
          prefetch={false}
          className={link}
          aria-current={options.view === "open" ? "page" : undefined}
        >
          Open quarantines
        </Link>
        <Link
          href={quarantineViewPath(base, { ...options, view: "closed" })}
          prefetch={false}
          className={link}
          aria-current={options.view === "closed" ? "page" : undefined}
        >
          Closed quarantines
        </Link>
      </nav>
      <form
        aria-label="Quarantine filters"
        className="space-y-3 rounded-lg border border-border bg-card p-4"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = Object.fromEntries(new FormData(event.currentTarget));
          router.push(quarantineViewPath(base, readQuarantineView({ ...fields, view: options.view })));
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 space-y-1">
            <label htmlFor={`${id}-status`} className="block text-sm font-medium">
              Status
            </label>
            <select id={`${id}-status`} className={field} name="status" defaultValue={options.status ?? ""}>
              <option value="">All statuses in this view</option>
              {quarantineGroups[options.view].map((status) => (
                <option key={status} value={status}>
                  {quarantineStatusLabels[status]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 space-y-1">
            <label htmlFor={`${id}-assignee`} className="block text-sm font-medium">
              Assignee
            </label>
            <select
              id={`${id}-assignee`}
              className={field}
              name="assigneeId"
              value={selectedAssignee}
              onChange={(event) => setSelectedAssignee(event.target.value)}
            >
              <option value="">Any assignee</option>
              <option value="unassigned">Unassigned</option>
              {showFallback && <option value={selectedAssignee}>Assignee from URL</option>}
              {!members.isError &&
                members.data?.map(({ userId, name }) => (
                  <option key={userId} value={userId}>
                    {name || "Workspace member"}
                  </option>
                ))}
            </select>
          </div>
          {(["escalated", "overdue"] as const).map((name) => (
            <div className="min-w-0 space-y-1" key={name}>
              <label htmlFor={`${id}-${name}`} className="block text-sm font-medium">
                {name === "escalated" ? "Escalated" : "Overdue"}
              </label>
              <select
                id={`${id}-${name}`}
                className={field}
                name={name}
                defaultValue={options[name] === undefined ? "" : String(options[name])}
              >
                <option value="">Either</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </div>
          ))}
        </div>
        {members.isPending && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading assignees…
          </p>
        )}
        {members.isError && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">Couldn’t load assignees.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void members.refetch()}>
              Retry assignees
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm">
            Apply filters
          </Button>
          <Link href={quarantineViewPath(base, { view: options.view })} prefetch={false} className={`${link} text-sm`}>
            Clear filters
          </Link>
        </div>
      </form>
    </>
  );
}
