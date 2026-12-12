import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunSummary } from "@testpulse/shared";
import { afterEach, expect, it, vi } from "vitest";
import { commentMarker, pullRequestTarget, renderComment, upsertComment } from "../src/github/pr-comment";

const app = "https://testpulse.example/o/acme/p/web";
const api = "https://api.github.example";
const target = { apiUrl: api, repository: "acme/web", number: 42, token: "test-token" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function summary(runNumber = 5, titleLength = 10): RunSummary {
  const test = (i: number) => ({
    title: `${"t".repeat(titleLength)} ${i}`,
    filePath: "tests/a.spec.ts",
    testCaseUrl: `${app}/tests/${i}`,
  });
  return {
    runId: "01950000-0000-7000-8000-000000000033",
    runNumber,
    status: "FAILED",
    counters: { total: 3, passed: 1, failed: 1, skipped: 0, flaky: 1, quarantinedFailed: 0 },
    newFailures: Array.from({ length: 50 }, (_, i) => test(i)),
    quarantinedFailures: Array.from({ length: 50 }, (_, i) => test(i + 50)),
    flaky: Array.from({ length: 50 }, (_, i) => test(i + 100)),
    dashboardUrl: `${app}/runs/${runNumber}`,
  };
}

function fakeGitHub(initial: Array<{ id: number; body: string | null }> = []) {
  const comments = [...initial];
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, options) => {
      if (typeof input !== "string") throw new Error("Expected a URL string");
      const url = new URL(input);
      const method = options?.method ?? "GET";
      calls.push(`${method} ${url.pathname}${url.search}`);
      expect(new Headers(options?.headers).get("authorization")).toBe("Bearer test-token");
      const body = typeof options?.body === "string" ? (JSON.parse(options.body) as { body: string }).body : "";
      if (method === "GET") {
        const page = Number(url.searchParams.get("page"));
        return Response.json(comments.slice((page - 1) * 100, page * 100));
      }
      if (method === "POST") {
        comments.push({ id: 1000 + comments.length, body });
        return Response.json({}, { status: 201 });
      }
      const id = Number(url.pathname.split("/").at(-1));
      const comment = comments.find((item) => item.id === id);
      if (!comment) return new Response(null, { status: 404 });
      comment.body = body;
      return Response.json({});
    }),
  );
  return { comments, calls };
}

it("[SC-GH-002] creates one run comment and updates the same comment on a re-run", async () => {
  const github = fakeGitHub([
    { id: 1, body: null },
    { id: 2, body: "Looks good to me" },
  ]);
  await upsertComment(target, async () => summary(5));
  await upsertComment(target, async () => summary(6));

  const ours = github.comments.filter((comment) => comment.body?.startsWith(commentMarker));
  expect(ours).toHaveLength(1);
  expect(ours[0]?.body).toContain("### TestPulse run #6: Failed");
  expect(github.calls).toEqual([
    "GET /repos/acme/web/issues/42/comments?per_page=100&page=1",
    "POST /repos/acme/web/issues/42/comments",
    "GET /repos/acme/web/issues/42/comments?per_page=100&page=1",
    "PATCH /repos/acme/web/issues/comments/1002",
  ]);
});

it("[SC-GH-002] finds the run comment on a later page of a long discussion", async () => {
  const chatter = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: `comment ${i}` }));
  const github = fakeGitHub([...chatter, { id: 500, body: `${commentMarker}\nold` }]);
  await upsertComment(target, async () => summary(7));
  expect(github.calls.at(-1)).toBe("PATCH /repos/acme/web/issues/comments/500");
  expect(github.comments.at(-1)?.body).toContain("run #7");
});

it("[SC-GH-002] cuts a long summary to fit a comment and links to the full run", () => {
  const body = renderComment(summary(8, 900));
  expect(body.startsWith(`${commentMarker}\n### TestPulse run #8`)).toBe(true);
  expect(body.length).toBeLessThanOrEqual(60_000);
  expect(body).toContain(`[Open the run in TestPulse](${app}/runs/8) to see every test._`);
  expect(renderComment(summary(9))).not.toContain("was cut");
});

it("[SC-GH-004] warns once and keeps going when GitHub refuses the comment", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      Response.json({ message: "Resource not accessible by integration" }, { status: 403 }),
    ),
  );
  await expect(upsertComment(target, async () => summary())).resolves.toBeUndefined();
  await expect(upsertComment(target, () => Promise.reject(new Error("summary down")))).resolves.toBeUndefined();
  expect(warn.mock.calls).toEqual([
    ["[TestPulse] Could not update the pull request comment."],
    ["[TestPulse] Could not update the pull request comment."],
  ]);
});

it("[SC-GH-002] reads the pull request from the workflow event only on pull request runs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "testpulse-event-"));
  try {
    const event = join(dir, "event.json");
    const other = join(dir, "push.json");
    await writeFile(event, JSON.stringify({ pull_request: { number: 42, head: { sha: "a".repeat(40) } } }));
    await writeFile(other, JSON.stringify({ ref: "refs/heads/main" }));
    const env = {
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "test-token",
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: event,
      GITHUB_REPOSITORY: "acme/web",
      GITHUB_API_URL: `${api}/`,
    };
    expect(pullRequestTarget(env)).toEqual(target);
    expect(pullRequestTarget({ ...env, GITHUB_API_URL: "" })).toMatchObject({ apiUrl: "https://api.github.com" });
    expect(pullRequestTarget({ ...env, GITHUB_EVENT_NAME: "push" })).toBeUndefined();
    expect(pullRequestTarget({ ...env, GITHUB_EVENT_PATH: other })).toBeUndefined();
    expect(pullRequestTarget({ ...env, GITHUB_TOKEN: " " })).toBeUndefined();
    expect(pullRequestTarget({ ...env, GITHUB_ACTIONS: "false" })).toBeUndefined();
    expect(pullRequestTarget({ ...env, GITHUB_REPOSITORY: "acme/web/../x y" })).toBeUndefined();
    expect(pullRequestTarget({ ...env, GITHUB_API_URL: "http://api.github.example" })).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
