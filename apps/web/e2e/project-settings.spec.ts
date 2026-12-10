import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function waitForTransitions(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  await waitForTransitions(page);
  const light = await new AxeBuilder({ page }).analyze();
  expect(light.violations).toEqual([]);

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/);
  await waitForTransitions(page);
  const dark = await new AxeBuilder({ page }).analyze();
  expect(dark.violations).toEqual([]);

  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await waitForTransitions(page);
}

const ok = (data: unknown) => ({ success: true, data });

interface MockOrg {
  id: string;
  name: string;
  slug: string;
  planTier: "FREE" | "PRO" | "ENTERPRISE";
  role: "VIEWER" | "MEMBER" | "ADMIN" | "OWNER";
  createdAt: string;
}

interface MockProject {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  description: string | null;
  defaultBranch: string;
  slaDays: number;
  retentionDays: number;
  flakyWindow: number;
  flakyThreshold: number;
  trackedBranches: string[];
  role: "VIEWER" | "MEMBER" | "ADMIN" | "OWNER";
  createdAt: string;
  updatedAt: string;
}

const ORG_1 = "01950000-0000-7000-8000-000000000001";
const PROJ_1 = "01950000-0000-7000-8000-000000000101";
const PROJ_2 = "01950000-0000-7000-8000-000000000102";

const buildOrg = (overrides: Partial<MockOrg> = {}): MockOrg => ({
  id: ORG_1,
  name: "Acme QA",
  slug: "acme-qa",
  planTier: "FREE",
  role: "OWNER",
  createdAt: "2026-10-01T00:00:00.000Z",
  ...overrides,
});

const buildProject = (overrides: Partial<MockProject> = {}): MockProject => ({
  id: PROJ_1,
  orgId: ORG_1,
  name: "Checkout Web",
  slug: "checkout-web",
  description: "Primary browser tests",
  defaultBranch: "main",
  slaDays: 14,
  retentionDays: 30,
  flakyWindow: 10,
  flakyThreshold: 3,
  trackedBranches: ["main"],
  role: "OWNER",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  ...overrides,
});

test.describe("Onboarding checklist on /runs", () => {
  test("[SC-ORG-009] guides a brand-new user through creating their first organization and project", async ({
    page,
  }) => {
    test.slow();
    const orgs: MockOrg[] = [];
    const projectsByOrg = new Map<string, MockProject[]>();
    let orgAttempts = 0;
    let releaseInitialOrgs!: () => void;
    const initialOrgsGate = new Promise<void>((resolve) => {
      releaseInitialOrgs = resolve;
    });

    await page.route("**/api/v1/orgs", async (route) => {
      if (route.request().method() === "GET") {
        orgAttempts += 1;
        if (orgAttempts === 1) {
          await initialOrgsGate;
          return route.fulfill({
            status: 500,
            json: { success: false, error: { code: "INTERNAL", message: "Orgs down" } },
          });
        }
        return route.fulfill({ json: ok(orgs) });
      }
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as { name: string; slug?: string };
        const created = buildOrg({ id: ORG_1, name: body.name, slug: body.slug ?? "acme-qa" });
        orgs.push(created);
        projectsByOrg.set(created.id, []);
        return route.fulfill({ status: 201, json: ok(created) });
      }
      return route.fallback();
    });

    await page.route("**/api/v1/orgs/*/projects", async (route) => {
      const orgId = route.request().url().split("/orgs/")[1]?.split("/projects")[0] ?? "";
      if (route.request().method() === "GET") return route.fulfill({ json: ok(projectsByOrg.get(orgId) ?? []) });
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as { name: string; slug?: string; description?: string };
        const created = buildProject({
          id: PROJ_1,
          orgId,
          name: body.name,
          slug: body.slug ?? "checkout-web",
          description: body.description ?? null,
        });
        projectsByOrg.set(orgId, [created]);
        return route.fulfill({ status: 201, json: ok(created) });
      }
      return route.fallback();
    });

    await page.goto("/runs");

    // Loading skeleton then non-alert error & retry on /runs
    await expect(page.getByTestId("runs-workspace-loading")).toBeVisible();
    releaseInitialOrgs();
    await expect(page.getByRole("heading", { level: 2, name: "Workspace unavailable" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Retry" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Test Runs" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Get started with TestPulse" })).toBeVisible();
    await expect(page.getByText("3. Connect your CI reporter")).toBeVisible();
    await expect(page.getByText("@testpulse/reporter", { exact: true })).toBeVisible();
    const createOrgBtn = page.getByRole("main").getByRole("button", { name: "Create organization" });
    await expect(createOrgBtn).toBeVisible();
    await expectNoAxeViolations(page);

    await createOrgBtn.click();
    const orgDialog = page.getByRole("dialog");
    await orgDialog.getByLabel("Organization name").fill("Acme QA");
    await orgDialog.getByRole("button", { name: "Create organization" }).click();

    await expect(orgDialog).toBeHidden();
    await expect(page.getByText("Active: Acme QA")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Create organization" })).toHaveCount(0);
    const createProjBtn = page.getByRole("main").getByRole("button", { name: "Create project" });
    await expect(createProjBtn).toBeVisible();
    await expectNoAxeViolations(page);

    await createProjBtn.click();
    const projDialog = page.getByRole("dialog");
    await projDialog.getByLabel("Project name").fill("Checkout Web");
    await projDialog.getByRole("button", { name: "Create project" }).click();

    await expect(projDialog).toBeHidden();
    await expect(page.getByRole("heading", { level: 2, name: "Get started with TestPulse" })).toBeHidden();
    await expect(page.getByText("Monitoring runs for Acme QA / Checkout Web.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Switch organization or project" })).toContainText("Acme QA");
    await expect(page.getByRole("button", { name: "Switch organization or project" })).toContainText("Checkout Web");
  });

  test("[SC-ORG-009] skips onboarding when an invited user already has a project, and gates Member onboarding CTA and /settings/project", async ({
    page,
  }) => {
    test.slow();
    let org = buildOrg({ name: "Invited Corp", role: "MEMBER" });
    let projects = [buildProject({ name: "Core Engine", role: "MEMBER" })];

    await page.route("**/api/v1/orgs", (route) => route.fulfill({ json: ok([org]) }));
    await page.route(`**/api/v1/orgs/${ORG_1}/projects`, (route) => route.fulfill({ json: ok(projects) }));

    await page.goto("/runs");
    await expect(page.getByText("Monitoring runs for Invited Corp / Core Engine.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Get started with TestPulse" })).toBeHidden();
    await expectNoAxeViolations(page);

    // Member in an org with zero projects sees informational note and no Create project button
    projects = [];
    org = buildOrg({ name: "Invited Corp", role: "MEMBER" });
    await page.reload();
    await expect(page.getByRole("heading", { level: 2, name: "Get started with TestPulse" })).toBeVisible();
    await expect(page.getByText("Ask an organization Admin or Owner to create the first project.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Create project" })).toHaveCount(0);
    await expectNoAxeViolations(page);

    // Navigate to /settings/project via header Account dropdown menu and verify Member empty-projects message
    await page.getByRole("button", { name: /Account menu/i }).click();
    await page.getByRole("menuitem", { name: "Project settings" }).click();
    await expect(page).toHaveURL(/\/settings\/project$/);
    await expect(page.getByText("No projects in this organization")).toBeVisible();
    await expect(page.getByText("Ask an organization Admin or Owner to create a project.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Create project" })).toHaveCount(0);
    await expectNoAxeViolations(page);
  });
});

test.describe("Project settings page (/settings/project)", () => {
  test("[SC-ORG-007] handles loading, error retry, admin update/delete, SLA selection, multi-project switch & fallback, viewer read-only, empty states and XSS", async ({
    page,
  }) => {
    test.slow();
    const hostileName = "<img src=x onerror=alert(1)>";
    const hostileSecondaryName = "<img src=x onerror=alert(2)>";
    let orgs: MockOrg[] = [buildOrg({ id: ORG_1, name: hostileName, planTier: "FREE", role: "ADMIN" })];
    let projects: MockProject[] = [
      buildProject({ id: PROJ_1, name: hostileName, role: "ADMIN", slaDays: 14, retentionDays: 30 }),
      buildProject({
        id: PROJ_2,
        name: hostileSecondaryName,
        slug: "mobile-api",
        description: "Mobile E2E",
        defaultBranch: "release",
        role: "ADMIN",
        slaDays: 7,
        retentionDays: 60,
      }),
    ];
    let orgAttempts = 0;
    let listAttempts = 0;
    let releaseInitialProjects!: () => void;
    const initialProjectsGate = new Promise<void>((resolve) => {
      releaseInitialProjects = resolve;
    });
    let patchFailureMode: "forbidden" | "server" | null = null;
    let holdPatch = false;
    let releasePatch!: () => void;
    let patchGate = Promise.resolve();
    let patchedBody: unknown;
    let deleteFailureMode: "server" | null = null;
    let holdDelete = false;
    let releaseDelete!: () => void;
    let deleteGate = Promise.resolve();

    await page.route("**/api/v1/orgs", async (route) => {
      orgAttempts += 1;
      if (orgAttempts === 1) {
        return route.fulfill({
          status: 500,
          json: { success: false, error: { code: "INTERNAL", message: "Orgs exploded" } },
        });
      }
      return route.fulfill({ json: ok(orgs) });
    });
    await page.route(`**/api/v1/orgs/${ORG_1}/projects`, async (route) => {
      listAttempts += 1;
      if (listAttempts === 1) {
        await initialProjectsGate;
        return route.fulfill({
          status: 500,
          json: { success: false, error: { code: "INTERNAL", message: "Server down" } },
        });
      }
      return route.fulfill({ json: ok(projects) });
    });
    await page.route("**/api/v1/projects/*", async (route) => {
      const projectId = route.request().url().split("/projects/")[1] ?? "";
      if (route.request().method() === "PATCH") {
        if (holdPatch) await patchGate;
        if (patchFailureMode === "forbidden") {
          return route.fulfill({
            status: 403,
            json: { success: false, error: { code: "FORBIDDEN", message: "Forbidden" } },
          });
        }
        if (patchFailureMode === "server") {
          return route.fulfill({
            status: 500,
            json: { success: false, error: { code: "INTERNAL", message: "Unexpected stack trace" } },
          });
        }
        patchedBody = route.request().postDataJSON();
        const existing = projects.find((p) => p.id === projectId) ?? projects[0];
        const updated = buildProject({
          ...existing,
          ...(patchedBody as Partial<MockProject>),
        });
        projects = projects.map((p) => (p.id === projectId ? updated : p));
        return route.fulfill({ json: ok(updated) });
      }
      if (route.request().method() === "DELETE") {
        if (holdDelete) await deleteGate;
        if (deleteFailureMode === "server") {
          return route.fulfill({
            status: 500,
            json: { success: false, error: { code: "INTERNAL", message: "Delete stack trace" } },
          });
        }
        projects = projects.filter((p) => p.id !== projectId);
        return route.fulfill({ status: 204 });
      }
      return route.fallback();
    });

    await page.route("**/api/v1/me/oauth-accounts", (route) =>
      route.fulfill({ json: ok({ accounts: [], hasPassword: true }) }),
    );

    await page.goto("/settings/project");

    // Org load 500 error & retry -> Projects loading skeleton -> 500 error & retry
    await expect(page.getByRole("main").getByRole("alert")).toContainText("couldn't load your organizations");
    await expect(page.getByRole("main").getByRole("alert")).not.toContainText("Orgs exploded");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("project-settings-loading")).toBeVisible();
    releaseInitialProjects();
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Try again" }).click();

    // Populated form + XSS inert rendering + effective retention hint + Settings nav
    const nameInput = page.getByLabel("Project name");
    await expect(nameInput).toHaveValue(hostileName);
    await expect(page.locator("img")).toHaveCount(0);
    await expect(page.getByText("Effective retention on Free tier: 7 days (plan max 7 days).")).toBeVisible();
    const settingsNav = page.getByRole("navigation", { name: "Settings navigation" });
    await expect(settingsNav.getByRole("link", { name: "Profile" })).toHaveAttribute("href", "/settings/profile");
    await expect(settingsNav.getByRole("link", { name: "Project" })).toHaveAttribute("aria-current", "page");
    await expectNoAxeViolations(page);

    // Client-side validation error for blank name, blank branch, invalid retention, plus server 403 & 500 alerts
    await nameInput.fill("   ");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Name is required");

    await nameInput.fill("Hardened Suite");
    await page.getByLabel("Default branch").fill("   ");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();

    await page.getByLabel("Default branch").fill("main");
    await page.getByLabel("Data retention (days)").fill("366");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();

    await page.getByLabel("Data retention (days)").fill("30");
    patchFailureMode = "forbidden";
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("do not have permission");

    patchFailureMode = "server";
    await page.getByRole("button", { name: "Save changes" }).click();
    const alertBanner = page.getByRole("main").getByRole("alert");
    await expect(alertBanner).toContainText("couldn't update project settings");
    await expect(alertBanner).not.toContainText("Unexpected stack trace");

    // Admin updates trimmed name/branch, clears description -> null (all resynced from server), SLA -> 30, retention -> 14 with Saving... guard
    patchFailureMode = null;
    holdPatch = true;
    patchGate = new Promise<void>((resolve) => {
      releasePatch = resolve;
    });
    await nameInput.fill("  Hardened Suite  ");
    await page.getByLabel("Description").fill("   ");
    await page.getByLabel("Default branch").fill("  develop  ");
    await page.getByRole("combobox", { name: "Quarantine SLA" }).click();
    await page.getByRole("option", { name: "30 days" }).click();
    await page.getByLabel("Data retention (days)").fill("14");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page.getByRole("button", { name: "Saving..." })).toBeDisabled();
    await expect(nameInput).toBeDisabled();
    releasePatch();
    holdPatch = false;

    const savedStatus = page.getByRole("status").filter({ hasText: "Project settings saved." });
    await expect(savedStatus).toBeVisible();
    await expect(nameInput).toHaveValue("Hardened Suite");
    await expect(page.getByLabel("Description")).toHaveValue("");
    await expect(page.getByLabel("Default branch")).toHaveValue("develop");
    expect(patchedBody).toEqual({
      name: "Hardened Suite",
      description: null,
      defaultBranch: "develop",
      slaDays: 30,
      retentionDays: 14,
    });
    await expect(page.getByRole("button", { name: "Switch organization or project" })).toContainText("Hardened Suite");

    // Editing any input clears the "Project settings saved." banner
    await page.getByLabel("Description").fill("Updated description");
    await expect(savedStatus).toHaveCount(0);

    // Switch to secondary project via WorkspaceSwitcher and verify form remounts
    await page.getByRole("button", { name: "Switch organization or project" }).click();
    await page.getByRole("menuitem", { name: hostileSecondaryName }).click();
    await expect(nameInput).toHaveValue(hostileSecondaryName);
    await expect(page.getByLabel("Default branch")).toHaveValue("release");

    // Delete dialog: XSS inert text + axe check + Cancel closes cleanly without deleting
    await page.getByRole("button", { name: "Delete project" }).click();
    const confirmDialog = page.getByRole("dialog");
    await expect(confirmDialog.getByRole("heading", { name: "Delete project" })).toBeVisible();
    await expect(confirmDialog).toContainText(hostileSecondaryName);
    await expect(page.locator("img")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(nameInput).toHaveValue(hostileSecondaryName);

    // Delete error closes dialog and renders safe error alert while keeping project active
    deleteFailureMode = "server";
    await page.getByRole("button", { name: "Delete project" }).click();
    await confirmDialog.getByRole("button", { name: "Confirm delete" }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("couldn't delete this project");
    await expect(page.getByRole("main").getByRole("alert")).not.toContainText("Delete stack trace");
    await expect(nameInput).toHaveValue(hostileSecondaryName);

    // Delete secondary project with in-flight Escape guard -> falls back to PROJ_1 ("Hardened Suite")
    deleteFailureMode = null;
    holdDelete = true;
    deleteGate = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    await page.getByRole("button", { name: "Delete project" }).click();
    await confirmDialog.getByRole("button", { name: "Confirm delete" }).click();
    await expect(confirmDialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(confirmDialog).toBeVisible();

    releaseDelete();
    holdDelete = false;
    await expect(confirmDialog).toBeHidden();
    await expect(nameInput).toHaveValue("Hardened Suite");
    await expect(page.getByRole("button", { name: "Switch organization or project" })).toContainText("Hardened Suite");
    expect(await page.evaluate(() => window.localStorage.getItem("testpulse-active-project-id"))).toBe(PROJ_1);

    // Delete last remaining project -> lands on empty no-projects state
    await page.getByRole("button", { name: "Delete project" }).click();
    await confirmDialog.getByRole("button", { name: "Confirm delete" }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByText("No projects in this organization")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Create project" })).toBeVisible();
    await expectNoAxeViolations(page);

    // Viewer read-only state
    orgs = [buildOrg({ id: ORG_1, name: "Viewer Org", role: "VIEWER" })];
    projects = [buildProject({ id: PROJ_1, name: "Read Only App", role: "VIEWER" })];
    await page.reload();
    await expect(page.getByLabel("Project name")).toBeDisabled();
    await expect(page.getByLabel("Description")).toBeDisabled();
    await expect(page.getByLabel("Default branch")).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Quarantine SLA" })).toBeDisabled();
    await expect(page.getByLabel("Data retention (days)")).toBeDisabled();
    await expect(page.getByText("Only Admins and Owners can edit or delete project settings.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete project" })).toHaveCount(0);
    await expectNoAxeViolations(page);

    // Empty no-org state
    orgs = [];
    projects = [];
    await page.reload();
    await expect(page.getByText("No organization selected")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Create organization" })).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test("[SC-FLK-011] Admin saves case-sensitive detection settings without changing another project", async ({
  page,
}) => {
  const projects = [
    buildProject({ role: "ADMIN", trackedBranches: ["main", "Release/v1"] }),
    buildProject({
      id: PROJ_2,
      name: "Mobile API",
      role: "ADMIN",
      flakyWindow: 20,
      flakyThreshold: 4,
      trackedBranches: [],
    }),
  ];
  const sent: Array<{ id: string; body: unknown }> = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/orgs", (route) => route.fulfill({ json: ok([buildOrg({ role: "ADMIN" })]) }));
  await page.route(`**/api/v1/orgs/${ORG_1}/projects`, (route) => route.fulfill({ json: ok(projects) }));
  await page.route("**/api/v1/projects/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    const body: unknown = route.request().postDataJSON();
    sent.push({ id, body });
    await gate;
    const updated = buildProject({
      role: "ADMIN",
      flakyWindow: 16,
      flakyThreshold: 4,
      trackedBranches: ["release/v1", "Release/v1"],
    });
    projects[0] = updated;
    return route.fulfill({ json: ok(updated) });
  });
  await page.goto("/settings/project");
  const window = page.getByLabel("Detection window (runs)");
  const threshold = page.getByLabel("Transition threshold");
  const branches = page.getByLabel("Tracked branches");
  const save = page.getByRole("button", { name: "Save changes" });
  await expect(window).toHaveValue("10");
  await expect(threshold).toHaveValue("3");
  await expect(branches).toHaveValue("main\nRelease/v1");
  await expect(page.getByText(/Changes apply on the next analysis/)).toBeVisible();
  await expectNoAxeViolations(page);

  await window.fill("5");
  await threshold.fill("5");
  await save.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(/Flaky threshold must be less/);
  expect(sent).toHaveLength(0);

  await window.fill("16");
  await threshold.fill("4");
  await branches.fill("release/v1\nRelease/v1");
  const savingResponse = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().endsWith(PROJ_1),
  );
  await save.click();
  try {
    await expect(page.getByRole("button", { name: "Saving..." })).toBeDisabled();
    await expect
      .poll(() => sent)
      .toEqual([
        {
          id: PROJ_1,
          body: {
            name: "Checkout Web",
            description: "Primary browser tests",
            defaultBranch: "main",
            slaDays: 14,
            retentionDays: 30,
            flakyWindow: 16,
            flakyThreshold: 4,
            trackedBranches: ["release/v1", "Release/v1"],
          },
        },
      ]);
    await page.getByRole("button", { name: "Switch organization or project" }).click();
    await page.getByRole("menuitem", { name: "Mobile API" }).click();
    await expect(window).toHaveValue("20");
    await expect(threshold).toHaveValue("4");
    await expect(branches).toHaveValue("");
    await expect(save).toBeEnabled();
  } finally {
    release();
  }
  await savingResponse;
  await expect(page.getByText("Project settings saved.")).toHaveCount(0);
  await expect(window).toHaveValue("20");
  await page.getByRole("button", { name: "Switch organization or project" }).click();
  await page.getByRole("menuitem", { name: "Checkout Web" }).click();
  await expect(window).toHaveValue("16");
  await expect(branches).toHaveValue("release/v1\nRelease/v1");
});

test("[SC-FLK-011] Viewer can read but cannot edit detection settings", async ({ page }) => {
  await page.route("**/api/v1/orgs", (route) => route.fulfill({ json: ok([buildOrg({ role: "VIEWER" })]) }));
  await page.route(`**/api/v1/orgs/${ORG_1}/projects`, (route) =>
    route.fulfill({
      json: ok([buildProject({ role: "VIEWER", flakyWindow: 12, flakyThreshold: 4, trackedBranches: [] })]),
    }),
  );
  await page.goto("/settings/project");
  const window = page.getByLabel("Detection window (runs)");
  await expect(window).toHaveValue("12");
  await expect(window).toBeDisabled();
  await expect(page.getByLabel("Transition threshold")).toBeDisabled();
  await expect(page.getByLabel("Tracked branches")).toBeDisabled();
  await expect(page.getByText(/Leave it blank to use the project’s default branch/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expectNoAxeViolations(page);
});
