import stripAnsi from "strip-ansi";
import { ApiClientError } from "./api-client";
import { workspaceClient, type WorkspaceClient } from "./workspace";

export function readRunNumber(input: string): number | null {
  if (!/^[1-9]\d{0,9}$/u.test(input)) return null;
  const value = Number(input);
  return value <= 2_147_483_647 ? value : null;
}

export async function resolveRunProject(
  orgSlug: string,
  projectSlug: string,
  signal: AbortSignal,
  workspace: Pick<WorkspaceClient, "listOrgs" | "listProjects"> = workspaceClient,
) {
  const org = (await workspace.listOrgs(signal)).find((item) => item.slug === orgSlug);
  if (!org) return null;

  const project = (await workspace.listProjects(org.id, signal)).find(
    (item) => item.orgId === org.id && item.slug === projectSlug,
  );
  return project ? { org, project } : null;
}

export const isRunAccessError = (error: unknown): boolean =>
  error instanceof ApiClientError && [401, 403, 404].includes(error.status);

export const failureText = (message: string | null, stack: string | null) => ({
  message: stripAnsi(message ?? ""),
  stack: stripAnsi(stack ?? ""),
});
