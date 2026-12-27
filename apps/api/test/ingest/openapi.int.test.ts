import { readFile } from "node:fs/promises";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import { ingestionDocument, samples } from "../../src/openapi/ingestion";

const database = useTestDatabase();

it("[SC-GTM-003] matches the registered public routes and checks ingestion examples against Fastify", async () => {
  const doc = await ingestionDocument();
  expect(doc.openapi).toBe("3.1.0");
  expect(doc.security).toEqual([{ projectKey: [] }]);
  const artifact = await readFile(new URL("../../../../docs/api/ingestion.openapi.json", import.meta.url), "utf8");
  expect(JSON.parse(artifact) as unknown).toEqual(doc);
  const registered: string[] = [];
  const app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test" }),
    db: database.db,
    logger: false,
    onRoute: ({ method, url }) => {
      if (url.startsWith("/api/v1/ingest/") && method !== "HEAD")
        registered.push(method + " " + url.replace(":runId", "{runId}"));
    },
  });
  try {
    await app.ready();
    const listed = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => method.toUpperCase() + " " + path),
    );
    expect(listed).toHaveLength(5);
    expect(listed.sort()).toEqual(registered.sort());
    const db = database.db;
    const org = await db.organization.create({ data: { name: "Docs", slug: "docs" } });
    const user = await db.user.create({ data: { name: "Owner", email: "docs@example.test" } });
    const project = await db.project.create({ data: { orgId: org.id, name: "Docs", slug: "docs" } });
    const { plaintextKey, ...hashed } = generateApiKeySecret();
    await db.apiKey.create({
      data: { ...hashed, orgId: org.id, projectId: project.id, createdById: user.id, name: "Example" },
    });
    const headers = { authorization: "Bearer " + plaintextKey };
    const base = "/api/v1/ingest/runs";
    for (const operation of listed) {
      const [method, path] = operation.split(" ");
      if (!path || !(method === "GET" || method === "POST")) throw new Error("Unexpected public operation");
      const response = await app.inject({ method, url: path.replace("{runId}", "example") });
      expect(response.statusCode).toBe(401);
      expect(doc.paths[path]?.[method.toLowerCase()]?.responses).toHaveProperty("401");
    }
    const start = await app.inject({ method: "POST", url: base, headers, payload: samples.start });
    expect(start.statusCode).toBe(201);
    const {
      data: { runId },
    } = z.object({ data: z.object({ runId: z.uuid() }) }).parse(start.json<unknown>());
    for (const [suffix, payload] of [
      ["results", samples.results],
      ["complete", samples.complete],
    ] as const) {
      const url = `${base}/${runId}/${suffix}`;
      expect((await app.inject({ method: "POST", url, headers, payload: {} })).statusCode).toBe(400);
      expect((await app.inject({ method: "POST", url, headers, payload })).statusCode).toBe(200);
    }
    expect(
      (await app.inject({ method: "POST", url: base, headers, payload: { ...samples.start, shardIndex: 2 } }))
        .statusCode,
    ).toBe(400);
    for (const url of [`${base}/${runId}/summary`, "/api/v1/ingest/quarantined-tests"]) {
      expect((await app.inject({ method: "GET", url, headers })).statusCode).toBe(200);
    }
  } finally {
    await app.close();
  }
});
