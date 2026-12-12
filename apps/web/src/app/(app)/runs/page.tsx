"use client";

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@testpulse/ui";
import Link from "next/link";
import { Suspense } from "react";
import { OnboardingChecklist } from "../../../components/OnboardingChecklist";
import { ProjectRunList, RunListLoading } from "../../../components/ProjectRunList";
import { analyticsDashboardPath } from "../../../lib/analytics";
import { flakyTestsDashboardPath } from "../../../lib/flaky-tests";
import { projectOverviewPath } from "../../../lib/project-overview";
import { testCasesDashboardPath } from "../../../lib/test-cases";
import { quarantineDashboardPath } from "../../../lib/quarantines";
import { getOnboardingStep } from "../../../lib/workspace";
import { useWorkspace } from "../../../providers/WorkspaceProvider";

export default function RunsPage() {
  const {
    orgsStatus,
    orgsError,
    orgs,
    activeOrg,
    projectsStatus,
    projectsError,
    projects,
    activeProject,
    refreshOrgs,
    refreshProjects,
  } = useWorkspace();
  const showOnboarding =
    orgsStatus === "ready" &&
    (orgs.length === 0 || (projectsStatus === "ready" && getOnboardingStep(orgs, projects) === "create-project"));
  const loadError =
    orgsStatus === "error"
      ? (orgsError ?? "We couldn’t load your organizations.")
      : projectsStatus === "error"
        ? (projectsError ?? "We couldn’t load your projects.")
        : null;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Test Runs</h1>
        {activeOrg && activeProject && (
          <p className="mt-1 text-sm text-muted-foreground">
            Monitoring runs for {activeOrg.name} / {activeProject.name}.
          </p>
        )}
        {orgsStatus === "ready" && projectsStatus === "ready" && activeOrg && activeProject && (
          <nav
            aria-label="Project test views"
            className="mt-2 flex flex-wrap gap-4 text-sm font-medium text-primary-link"
          >
            <Link
              className="hover:underline"
              href={projectOverviewPath(activeOrg.slug, activeProject.slug)}
              prefetch={false}
            >
              Project overview
            </Link>
            <Link
              className="hover:underline"
              href={flakyTestsDashboardPath(activeOrg.slug, activeProject.slug)}
              prefetch={false}
            >
              View flaky tests
            </Link>
            <Link
              className="hover:underline"
              href={quarantineDashboardPath(activeOrg.slug, activeProject.slug)}
              prefetch={false}
            >
              View quarantines
            </Link>
            <Link
              className="hover:underline"
              href={testCasesDashboardPath(activeOrg.slug, activeProject.slug)}
              prefetch={false}
            >
              Search test cases
            </Link>
            <Link
              className="hover:underline"
              href={analyticsDashboardPath(activeOrg.slug, activeProject.slug)}
              prefetch={false}
            >
              View analytics
            </Link>
          </nav>
        )}
      </header>

      {orgsStatus === "loading" && (
        <div data-testid="runs-workspace-loading">
          <Skeleton className="h-28 w-full" />
        </div>
      )}
      {orgsStatus === "ready" && projectsStatus === "loading" && <RunListLoading />}
      {loadError && (
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-base">
              Workspace unavailable
            </CardTitle>
            <CardDescription>{loadError}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" size="sm" onClick={orgsStatus === "error" ? refreshOrgs : refreshProjects}>
              Retry
            </Button>
          </CardContent>
        </Card>
      )}
      {showOnboarding && <OnboardingChecklist />}
      {orgsStatus === "ready" && projectsStatus === "ready" && activeOrg && activeProject && (
        <Suspense fallback={<RunListLoading />}>
          <ProjectRunList projectId={activeProject.id} orgSlug={activeOrg.slug} projectSlug={activeProject.slug} />
        </Suspense>
      )}
    </div>
  );
}
