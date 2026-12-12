"use client";

import { useQuery } from "@tanstack/react-query";
import { Button, Input, StatusBadge } from "@testpulse/ui";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import {
  EMPTY_TEST_CASE_FILTERS,
  flakyOptions,
  listTestCases,
  quarantineOptions,
  readTestCaseFilters,
  statusOptions,
  testCaseFilterSearch,
  type TestCaseFilters,
} from "../lib/test-cases";
import { FlakyBadge } from "./FlakyBadge";

const link = "font-medium text-primary-link hover:underline";
const select =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const resultBadges = { PASSED: "passed", FAILED: "failed", SKIPPED: "skipped", FLAKY: "flaky" } as const;
const queryOptions = { retry: false, gcTime: 0 } as const;
type Slugs = { orgSlug: string; projectSlug: string };
type Workspace = NonNullable<Awaited<ReturnType<typeof resolveRunProject>>>;

function Unavailable() {
  return <p role="alert">This project is unavailable or you no longer have access.</p>;
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert">Couldn’t load test cases.</p>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={select}>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

function FilterForm({ filters, apply }: { filters: TestCaseFilters; apply: (search: string) => void }) {
  const source = testCaseFilterSearch(filters);
  const [draft, setDraft] = useState({ source, values: filters });
  if (draft.source !== source) setDraft({ source, values: filters });
  const change = (field: keyof TestCaseFilters) => (value: string) =>
    setDraft((current) => ({ ...current, values: { ...current.values, [field]: value } }));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(testCaseFilterSearch(readTestCaseFilters(new URLSearchParams({ ...draft.values }))));
  }

  return (
    <form aria-label="Test case filters" onSubmit={submit} className="rounded-lg border border-border bg-card p-4">
      <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]">
        <Input
          label="Title contains"
          value={draft.values.q}
          maxLength={200}
          onChange={(event) => change("q")(event.target.value)}
        />
        <Choice label="Latest result" value={draft.values.status} options={statusOptions} onChange={change("status")} />
        <Choice
          label="Flaky state"
          value={draft.values.flakyState}
          options={flakyOptions}
          onChange={change("flakyState")}
        />
        <Choice
          label="Quarantine"
          value={draft.values.quarantined}
          options={quarantineOptions}
          onChange={change("quarantined")}
        />
        <Input
          label="Label"
          value={draft.values.label}
          maxLength={200}
          onChange={(event) => change("label")(event.target.value)}
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm">
            Search
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setDraft({ source, values: EMPTY_TEST_CASE_FILTERS });
              if (source) apply("");
            }}
          >
            Clear
          </Button>
        </div>
      </div>
    </form>
  );
}

function Results({
  orgSlug,
  projectSlug,
  workspace,
  filters,
}: Slugs & { workspace: Workspace; filters: TestCaseFilters }) {
  const scope = useId();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const projectId = workspace.project.id;
  const cursor = cursors.at(-1) ?? null;
  const list = useQuery({
    ...queryOptions,
    queryKey: ["test-cases", scope, projectId, testCaseFilterSearch(filters), cursor],
    queryFn: ({ signal }) => listTestCases(projectId, filters, cursor, signal),
  });
  if (isRunAccessError(list.error)) return <Unavailable />;
  const next = !list.isError && list.data?.meta.cursor;
  const filtered = testCaseFilterSearch(filters) !== "";
  return (
    <>
      {list.isPending ? (
        <p role="status">Loading test cases…</p>
      ) : list.isError ? (
        <LoadError retry={() => void list.refetch()} />
      ) : list.data.data.length === 0 ? (
        <p role="status">
          {cursor
            ? "No test cases on this page."
            : filtered
              ? "No test cases match these filters."
              : "No test cases yet."}
        </p>
      ) : (
        <ul aria-label="Test cases" className="space-y-2">
          {list.data.data.map((row) => {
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
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={resultBadges[row.lastStatus]} size="sm" />
                    <FlakyBadge state={row.flakyState} />
                    {row.isQuarantined && <StatusBadge status="quarantined" size="sm" />}
                  </span>
                </div>
                <p className="mt-1 break-all text-sm text-muted-foreground">
                  {row.suite.name} · {row.suite.filePath}
                  {row.runnerProject ? ` · ${row.runnerProject}` : ""}
                </p>
                {row.labels.length > 0 && (
                  <p className="mt-1 break-all text-sm text-muted-foreground">Labels: {row.labels.join(", ")}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(cursors.length > 1 || next) && (
        <nav aria-label="Test case pages" className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={cursors.length < 2}
            onClick={() => setCursors((pages) => (pages.length > 1 ? pages.slice(0, -1) : pages))}
          >
            Previous page
          </Button>
          <span className="text-sm">Page {cursors.length}</span>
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

/** Searches a project's test cases by title, latest result, flaky state, quarantine and label. Filters live in the URL. */
export function ProjectTestCases({ orgSlug, projectSlug }: Slugs) {
  const scope = useId();
  const router = useRouter();
  const pathname = usePathname();
  const filters = readTestCaseFilters(useSearchParams());
  const filterKey = testCaseFilterSearch(filters);
  const lookup = useQuery({
    ...queryOptions,
    queryKey: ["test-cases-workspace", scope, orgSlug, projectSlug],
    queryFn: ({ signal }) => resolveRunProject(orgSlug, projectSlug, signal),
  });
  return (
    <div className="space-y-4">
      <Link href="/runs" className={link}>
        Back to Test Runs
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">Test cases</h1>
      {lookup.isPending ? (
        <p role="status">Loading project…</p>
      ) : isRunAccessError(lookup.error) ? (
        <Unavailable />
      ) : lookup.isError ? (
        <LoadError retry={() => void lookup.refetch()} />
      ) : lookup.data ? (
        <>
          <p className="break-words text-sm text-muted-foreground">
            {lookup.data.org.name} / {lookup.data.project.name}
          </p>
          <FilterForm
            filters={filters}
            apply={(search) => router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false })}
          />
          <Results
            key={JSON.stringify([lookup.data.project.id, filterKey])}
            orgSlug={orgSlug}
            projectSlug={projectSlug}
            workspace={lookup.data}
            filters={filters}
          />
        </>
      ) : (
        <Unavailable />
      )}
    </div>
  );
}
