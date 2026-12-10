"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import Link from "next/link";
import { useId, useState } from "react";
import { listFlakyTests } from "../lib/flaky-tests";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import { useProjectFlakyRealtime } from "../lib/use-project-flaky-realtime";
import { FlakyBadge } from "./FlakyBadge";

const link = "font-medium text-primary-link hover:underline";
const queryOptions = { retry: false, gcTime: 0 } as const;
type Slugs = { orgSlug: string; projectSlug: string };
type Workspace = NonNullable<Awaited<ReturnType<typeof resolveRunProject>>>;

function Unavailable({ retry }: { retry?: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert">This project is unavailable or you no longer have access.</p>
      {retry && (
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          Check access again
        </Button>
      )}
    </div>
  );
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert">Couldn’t load flaky tests.</p>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}

function Ranking({ orgSlug, projectSlug, workspace, retry }: Slugs & { workspace: Workspace; retry: () => void }) {
  const scope = useId();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [denied, setDenied] = useState(false);
  const projectId = workspace.project.id;
  const cursor = cursors.at(-1) ?? null;
  const ranking = useQuery({
    ...queryOptions,
    queryKey: ["ranked-flaky-tests", scope, projectId, cursor],
    enabled: !denied,
    queryFn: async ({ signal }) => {
      try {
        return await listFlakyTests(projectId, cursor, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) {
          setCursors([null]);
          setDenied(true);
        }
        throw error;
      }
    },
  });

  useProjectFlakyRealtime({
    projectId: denied ? undefined : projectId,
    orgId: workspace.org.id,
    scope,
    onAccessLost: () => {
      setCursors([null]);
      setDenied(true);
    },
  });

  if (denied || isRunAccessError(ranking.error)) return <Unavailable retry={retry} />;
  const next = !ranking.isError && ranking.data?.meta.cursor;
  return (
    <>
      <p className="break-words text-sm text-muted-foreground">
        {workspace.org.name} / {workspace.project.name}
      </p>
      {ranking.isPending ? (
        <p role="status">Loading flaky tests…</p>
      ) : ranking.isError ? (
        <LoadError retry={() => void ranking.refetch()} />
      ) : ranking.data.data.length === 0 ? (
        <p role="status">{cursor ? "No flaky tests on this page." : "No flaky tests detected."}</p>
      ) : (
        <ul aria-label="Ranked flaky tests" className="space-y-2">
          {ranking.data.data.map((row) => {
            const href = testCaseDashboardPath(orgSlug, projectSlug, row.id);
            return (
              <li key={row.id} className="rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  {href ? (
                    <Link className={`${link} break-all`} prefetch={false} href={href}>
                      {row.title}
                    </Link>
                  ) : (
                    <span className="break-all">{row.title}</span>
                  )}
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <FlakyBadge state={row.flakyState} />
                    <span className="font-semibold">
                      Score <span>{row.flakyScore}/100</span>
                    </span>
                  </span>
                </div>
                <p className="mt-1 break-all text-sm text-muted-foreground">
                  {row.suite.name} · {row.suite.filePath}
                </p>
                {row.lastFlakyAt && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Last flaky: <time dateTime={row.lastFlakyAt}>{new Date(row.lastFlakyAt).toLocaleString()}</time>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(cursors.length > 1 || next) && (
        <nav aria-label="Flaky-test pages" className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={cursors.length < 2}
            onClick={() => setCursors((pages) => (pages.length > 1 ? pages.slice(0, -1) : pages))}
          >
            Previous page
          </Button>
          <span role="status" className="text-sm">
            Page {cursors.length}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!next || cursors.includes(next)}
            onClick={() => {
              if (next) setCursors((pages) => (pages.includes(next) ? pages : [...pages, next]));
            }}
          >
            Next page
          </Button>
        </nav>
      )}
    </>
  );
}

export function ProjectFlakyTests({ orgSlug, projectSlug }: Slugs) {
  const scope = useId();
  const [attempt, setAttempt] = useState(0);
  const lookup = useQuery({
    ...queryOptions,
    queryKey: ["flaky-tests-workspace", scope, orgSlug, projectSlug],
    queryFn: ({ signal }) => resolveRunProject(orgSlug, projectSlug, signal),
  });
  return (
    <div className="space-y-4">
      <Link href="/runs" className={link}>
        Back to Test Runs
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">Flaky tests</h1>
      {lookup.isPending ? (
        <p role="status">Loading project…</p>
      ) : isRunAccessError(lookup.error) ? (
        <Unavailable />
      ) : lookup.isError ? (
        <LoadError retry={() => void lookup.refetch()} />
      ) : lookup.data ? (
        <Ranking
          key={JSON.stringify([lookup.data.project.id, attempt])}
          orgSlug={orgSlug}
          projectSlug={projectSlug}
          workspace={lookup.data}
          retry={() => setAttempt((value) => value + 1)}
        />
      ) : (
        <Unavailable />
      )}
    </div>
  );
}
