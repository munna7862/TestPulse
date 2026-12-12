"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { can, type TestCaseDetail as CaseData, type TestCaseHistoryItem, type FlakyReason } from "@testpulse/shared";
import { Button, Input, StatusBadge } from "@testpulse/ui";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { failureText, isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { getRunResult, runDashboardPath } from "../lib/runs";
import { getTestCase, getTestCaseHistory, testCaseDashboardPath } from "../lib/test-case-detail";
import { useProjectFlakyRealtime } from "../lib/use-project-flaky-realtime";
import { FlakyBadge } from "./FlakyBadge";
import { OpenQuarantineDialog } from "./OpenQuarantineDialog";
import { CaseAnnotationPanel } from "./TestCaseAnnotations";
import { TestCaseLabels } from "./TestCaseLabels";
import { TestCaseQuarantinePanel } from "./TestCaseQuarantinePanel";

const queryOptions = { retry: false, gcTime: 0 } as const;
const link = "font-medium text-primary-link hover:underline";
const panel = "space-y-3 rounded-lg border border-border bg-card p-4";
const resultBadges = { PASSED: "passed", FAILED: "failed", SKIPPED: "skipped", FLAKY: "flaky" } as const;
const formatDuration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);
const formatDate = (iso: string) => new Date(iso).toLocaleString();

type Slugs = { orgSlug: string; projectSlug: string };
type ChildProps = Slugs & { data: CaseData; scope: string; deny: () => void };

function FlakyReasonText({ reason }: { reason: FlakyReason }) {
  switch (reason.kind) {
    case "retry-flakes":
      return (
        <>
          Passed on retry in {reason.count} {reason.count === 1 ? "execution" : "executions"}.
        </>
      );
    case "same-commit":
      return (
        <>
          Both passed and failed on {reason.count} {reason.count === 1 ? "commit" : "commits"}.
        </>
      );
    case "transitions":
      return (
        <>
          Switched between passing and failing {reason.count} times on{" "}
          <code className="break-all">{reason.branch}</code>.
        </>
      );
    case "awaiting-clean-passes":
      return (
        <>
          Kept its previous classification: {reason.count} of 20 consecutive passes without retries on tracked branches.
        </>
      );
  }
}

function WhyFlaky({ reasons }: { reasons: CaseData["flakyReasons"] }) {
  return (
    <section aria-labelledby="case-flaky-heading" className={panel}>
      <h2 id="case-flaky-heading" className="text-lg font-semibold">
        Why flaky?
      </h2>
      {!reasons ? (
        <p className="text-sm text-muted-foreground">No explanation has been recorded yet.</p>
      ) : reasons.length === 0 ? (
        <p className="text-sm text-muted-foreground">The latest assessment found no signs of flakiness.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Signals saved with the latest flaky assessment.</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {reasons.map((reason, index) => (
              <li key={index}>
                <FlakyReasonText reason={reason} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function DurationTrend({ rows }: { rows: TestCaseHistoryItem[] }) {
  const durations = rows.map((row) => row.durationMs).reverse();
  const max = Math.max(1, ...durations);
  const points = durations.map((ms, index) => ({
    x: durations.length === 1 ? 120 : 4 + (index * 232) / (durations.length - 1),
    y: 52 - (ms / max) * 46,
  }));
  const latest = durations.at(-1) ?? 0;
  return (
    <figure className="space-y-1">
      <svg
        viewBox="0 0 240 58"
        className="h-16 w-full max-w-sm rounded-md bg-muted text-primary-link"
        role="img"
        aria-label={`Duration trend across ${durations.length} executions, oldest to newest; latest ${formatDuration(latest)}`}
      >
        <polyline
          points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        {points.map(({ x, y }) => (
          <circle key={x} cx={x} cy={y} r="2.5" fill="currentColor" />
        ))}
      </svg>
      <figcaption className="text-xs text-muted-foreground">
        Execution duration, oldest to newest. Values are listed below.
      </figcaption>
    </figure>
  );
}

function History({ data, scope, deny, orgSlug, projectSlug }: ChildProps) {
  const inputId = useId();
  const [draft, setDraft] = useState("");
  const [branch, setBranch] = useState("");
  const history = useQuery({
    ...queryOptions,
    queryKey: ["test-case", scope, data.id, "history", branch],
    queryFn: async ({ signal }) => {
      try {
        return await getTestCaseHistory(data.projectId, data.id, branch, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });

  return (
    <section aria-labelledby="case-history-heading" className={panel}>
      <h2 id="case-history-heading" className="text-lg font-semibold">
        Execution history
      </h2>
      <p className="text-sm text-muted-foreground">Up to 20 recent executions.</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setBranch(draft.trim());
        }}
      >
        <div className="space-y-1">
          <label htmlFor={inputId} className="block text-sm font-medium">
            Branch
          </label>
          <Input
            id={inputId}
            value={draft}
            maxLength={255}
            placeholder="All branches"
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" size="sm">
          Filter history
        </Button>
        {branch && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft("");
              setBranch("");
            }}
          >
            Clear branch filter
          </Button>
        )}
      </form>
      {branch && <p className="break-all text-sm text-muted-foreground">Showing branch: {branch}</p>}
      {history.isPending ? (
        <p role="status">Loading execution history…</p>
      ) : history.isError ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive">
            Couldn’t load execution history.
          </p>
          <Button variant="outline" size="sm" onClick={() => void history.refetch()}>
            Retry history
          </Button>
        </div>
      ) : history.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {branch ? "No executions match this branch." : "No executions recorded yet."}
        </p>
      ) : (
        <>
          <DurationTrend rows={history.data} />
          {history.data[0] && (
            <Link
              className={`${link} text-sm`}
              href={runDashboardPath(orgSlug, projectSlug, history.data[0].runNumber)}
            >
              Open most recent execution
            </Link>
          )}
          <ol className="divide-y divide-border">
            {history.data.map((result) => (
              <li key={result.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                <Link className={link} href={runDashboardPath(orgSlug, projectSlug, result.runNumber)}>
                  Run #{result.runNumber}
                </Link>
                <StatusBadge status={resultBadges[result.status]} size="sm" />
                <span className="break-all">{result.branch}</span>
                <span>{formatDuration(result.durationMs)}</span>
                <time dateTime={result.createdAt} className="text-muted-foreground">
                  {formatDate(result.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function Failure({ data, scope, deny }: ChildProps) {
  const [expanded, setExpanded] = useState(false);
  const failure = data.latestFailure;
  const detail = useQuery({
    ...queryOptions,
    queryKey: ["test-case", scope, data.id, "failure", failure?.runId, failure?.resultId],
    enabled: expanded && failure !== null,
    queryFn: async ({ signal }) => {
      if (!failure) throw new Error("Missing failure reference");
      try {
        const result = await getRunResult(data.projectId, failure.runId, failure.resultId, signal);
        if (
          result.id !== failure.resultId ||
          result.runId !== failure.runId ||
          result.testCaseId !== data.id ||
          result.status !== "FAILED"
        ) {
          throw new Error("Mismatched failure");
        }
        return failureText(result.errorMessage, result.stackTrace);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  return (
    <section aria-labelledby="case-failure-heading" className={panel}>
      <h2 id="case-failure-heading" className="text-lg font-semibold">
        Latest failure
      </h2>
      {failure ? (
        <>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={expanded}
            aria-controls="case-failure-text"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Hide latest failure" : "Show latest failure"}
          </Button>
          <div id="case-failure-text" hidden={!expanded} className="space-y-2">
            {expanded &&
              (detail.isPending ? (
                <p role="status">Loading failure details…</p>
              ) : detail.isError ? (
                <>
                  <p role="alert" className="text-destructive">
                    Couldn’t load the latest failure.
                  </p>
                  <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
                    Retry failure
                  </Button>
                </>
              ) : detail.data.message || detail.data.stack ? (
                [detail.data.message, detail.data.stack].map(
                  (value, index) =>
                    value && (
                      <pre key={index} className="whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">
                        {value}
                      </pre>
                    ),
                )
              ) : (
                <p className="text-sm text-muted-foreground">No error details recorded.</p>
              ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No failed execution recorded.</p>
      )}
    </section>
  );
}

function Unavailable({ retry }: { retry?: () => void }) {
  return (
    <section className={panel}>
      <h1 className="text-xl font-semibold">Test case unavailable</h1>
      <p className="text-sm text-muted-foreground">
        This test case couldn’t be loaded. It may not exist or you may not have access.
      </p>
      {retry && (
        <Button variant="outline" size="sm" onClick={retry}>
          Retry test case
        </Button>
      )}
    </section>
  );
}

function CaseLookup({ orgSlug, projectSlug, testCaseId, retry }: Slugs & { testCaseId: string; retry: () => void }) {
  const scope = useId();
  const [accessLost, setAccessLost] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [quarantineNotice, setQuarantineNotice] = useState("");
  const quarantineHeading = useRef<HTMLHeadingElement>(null);
  const queryClient = useQueryClient();
  const summaryKey = ["test-case", scope, "summary", orgSlug, projectSlug, testCaseId];
  const lookup = useQuery({
    ...queryOptions,
    queryKey: summaryKey,
    enabled: !accessLost,
    queryFn: async ({ signal }) => {
      const workspace = await resolveRunProject(orgSlug, projectSlug, signal);
      if (!workspace) return null;
      return { workspace, data: await getTestCase(workspace.project.id, testCaseId, signal) };
    },
  });
  useProjectFlakyRealtime({
    projectId: !accessLost && !lookup.isError ? lookup.data?.workspace.project.id : undefined,
    orgId: lookup.data?.workspace.org.id,
    scope,
    testCaseId,
    onAccessLost: () => setAccessLost(true),
  });
  if (accessLost || lookup.isError) return <Unavailable retry={retry} />;
  if (lookup.isPending) return <p role="status">Loading test case…</p>;
  if (!lookup.data) return <Unavailable retry={retry} />;
  const { workspace, data } = lookup.data;
  const child = { orgSlug, projectSlug, data, scope, deny: () => setAccessLost(true) };
  const quarantineOpen =
    data.isQuarantined || data.quarantine?.status === "ACTIVE" || data.quarantine?.status === "INVESTIGATING";

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(data.suite.filePath);
      setCopyStatus("File path copied.");
    } catch {
      setCopyStatus("Couldn’t copy the file path. You can select and copy it.");
    }
  }

  return (
    <>
      <nav aria-label="Test case breadcrumb">
        <ol className="flex flex-wrap gap-2 break-all text-sm text-muted-foreground">
          {[workspace.org.name, workspace.project.name, data.suite.name].map((label, index) => (
            <li key={index}>
              {label} <span aria-hidden="true">/</span>
            </li>
          ))}
          <li aria-current="page">{data.title}</li>
        </ol>
      </nav>
      <header className={panel}>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-all text-2xl font-bold tracking-tight">{data.title}</h1>
          <StatusBadge status={resultBadges[data.lastStatus]} size="sm" />
          {data.isQuarantined && <StatusBadge status="quarantined" size="sm" />}
        </div>
        <p className="break-all text-sm text-muted-foreground">{data.titlePath.join(" › ")}</p>
        <p className="break-all text-sm">
          <code>{data.suite.filePath}</code>
        </p>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-medium">Runner project</dt>
            <dd>{data.runnerProject ?? "Not reported"}</dd>
          </div>
          <div>
            <dt className="font-medium">Flaky state</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {data.flakyState === "STABLE" ? <span>Stable</span> : <FlakyBadge state={data.flakyState} />}
              <span>Score {data.flakyScore}/100</span>
            </dd>
          </div>
          <div>
            <dt className="font-medium">Tags</dt>
            <dd className="break-all">{data.tags.join(", ") || "None"}</dd>
          </div>
          <div>
            <dt className="font-medium">Labels</dt>
            <dd>
              <TestCaseLabels
                projectId={workspace.project.id}
                testCaseId={data.id}
                labels={data.labels}
                canEdit={can(workspace.project.role, "label.manage")}
                onSaved={(labels) =>
                  queryClient.setQueryData<typeof lookup.data>(
                    summaryKey,
                    (current) => current && { ...current, data: { ...current.data, labels } },
                  )
                }
              />
            </dd>
          </div>
          <div>
            <dt className="font-medium">Last seen</dt>
            <dd>
              <time dateTime={data.lastSeenAt}>{formatDate(data.lastSeenAt)}</time>
            </dd>
          </div>
          {data.lastFlakyAt && (
            <div>
              <dt className="font-medium">Last flaky</dt>
              <dd>
                <time dateTime={data.lastFlakyAt}>{formatDate(data.lastFlakyAt)}</time>
              </dd>
            </div>
          )}
        </dl>
        <Button variant="outline" size="sm" onClick={() => void copyPath()}>
          Copy file path
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {copyStatus}
        </p>
      </header>
      {data.flakyState !== "STABLE" && <WhyFlaky reasons={data.flakyReasons} />}
      <TestCaseQuarantinePanel
        {...child}
        headingRef={quarantineHeading}
        notice={quarantineNotice}
        orgId={workspace.org.id}
        canTransition={can(workspace.project.role, "quarantine.transition")}
        notify={setQuarantineNotice}
        focusPanel={() => quarantineHeading.current?.focus()}
        refreshCase={() => lookup.refetch()}
        actions={
          can(workspace.project.role, "quarantine.create") && (
            <OpenQuarantineDialog
              available={!quarantineOpen}
              orgId={workspace.org.id}
              projectId={workspace.project.id}
              testCaseId={data.id}
              scope={scope}
              deny={child.deny}
              focusPanel={() => quarantineHeading.current?.focus()}
              onOutcome={(message, created) => {
                setQuarantineNotice(message);
                if (created) {
                  queryClient.setQueryData<typeof lookup.data>(
                    summaryKey,
                    (current) =>
                      current && {
                        ...current,
                        data: {
                          ...current.data,
                          isQuarantined: true,
                          quarantine: { id: created.id, status: created.status },
                        },
                      },
                  );
                }
                void lookup.refetch();
              }}
            />
          )
        }
      />
      <CaseAnnotationPanel
        key={JSON.stringify([scope, workspace.org.id, data.projectId, data.id])}
        scope={scope}
        orgId={workspace.org.id}
        projectId={data.projectId}
        testCaseId={data.id}
        role={workspace.project.role}
        deny={child.deny}
      />
      <History {...child} />
      <Failure {...child} />
    </>
  );
}

export function TestCaseDetail(props: Slugs & { testCaseId: string }) {
  const [attempt, setAttempt] = useState(0);
  const valid = testCaseDashboardPath(props.orgSlug, props.projectSlug, props.testCaseId);
  return (
    <div className="space-y-4">
      <Link href="/runs" className={`${link} text-sm`}>
        Back to test runs
      </Link>
      {valid ? (
        <CaseLookup key={`${valid}:${attempt}`} {...props} retry={() => setAttempt((value) => value + 1)} />
      ) : (
        <Unavailable />
      )}
    </div>
  );
}
