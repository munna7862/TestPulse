import { writeFile } from "node:fs/promises";
import { STATUS_CODES } from "node:http";
import type { PrismaClient } from "@testpulse/db";
import {
  ApiFailureSchema,
  IngestRunParamsSchema,
  QuarantinedTestsQuerySchema,
  StartRunBodySchema,
} from "@testpulse/shared";
import Fastify, { type FastifySchema } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { z } from "zod";
import { MemoryRateLimitStore } from "../modules/auth/rate-limiter";
import { ingestRoutes } from "../modules/ingest/ingest.routes";

export const samples = {
  start: {
    externalRunId: "example-001",
    branch: "main",
    commitSha: "ABCDEF0",
    ciProvider: "local",
    shardIndex: 1,
    shardTotal: 1,
    expectedTestCount: 1,
    runner: { name: "other" },
    reporterVersion: "1.0.0",
    startedAt: "2026-12-01T00:00:00Z",
  },
  results: {
    batchId: "c1fa3ed2-9f6a-43bb-a507-92c05827dcab",
    shardIndex: 1,
    results: [
      {
        filePath: "tests/cart.spec.ts",
        titlePath: ["Cart", "adds an item"],
        status: "passed",
        retryCount: 0,
        durationMs: 200,
      },
    ],
  },
  complete: { shardIndex: 1, outcome: "passed", finishedAt: "2026-12-01T00:00:01Z" },
};

const base = "/api/v1/ingest";
const operations = new Map<string, [string, string, unknown?]>([
  ["POST " + base + "/runs", ["startRun", "Start a run or join a shard", samples.start]],
  ["POST " + base + "/runs/{runId}/results", ["sendResults", "Send an idempotent result batch", samples.results]],
  ["POST " + base + "/runs/{runId}/complete", ["completeShard", "Complete one shard", samples.complete]],
  ["GET " + base + "/runs/{runId}/summary", ["getRunSummary", "Read the run summary"]],
  ["GET " + base + "/quarantined-tests", ["getQuarantinedTests", "List open quarantine identifiers"]],
]);

function jsonSchema(value: unknown, io: "input" | "output") {
  if (!(value instanceof z.ZodType)) throw new Error("Expected a Zod route schema");
  const schema = z.toJSONSchema(value, { io, target: "draft-2020-12" });
  delete schema.$schema;
  if (value === StartRunBodySchema) {
    // JSON Schema patterns cannot carry the JS case-insensitive flag.
    const sha = schema.properties?.commitSha;
    if (!sha || typeof sha !== "object" || sha.pattern !== "^[0-9a-f]{7,64}$") throw new Error("Missing commit SHA");
    sha.pattern = "^[0-9a-fA-F]{7,64}$";
  }
  return schema;
}

function operation(key: string, route: FastifySchema) {
  const metadata = operations.get(key);
  if (!metadata || !route.response) throw new Error("Undocumented operation: " + key);
  const [operationId, summary, example] = metadata;
  if (
    (route.params !== undefined) !== key.includes("{runId}") ||
    (route.params !== undefined && route.params !== IngestRunParamsSchema) ||
    (route.querystring !== undefined) !== key.endsWith("/quarantined-tests") ||
    (route.querystring !== undefined &&
      (route.querystring !== QuarantinedTestsQuerySchema ||
        Object.keys(QuarantinedTestsQuerySchema.shape).length !== 0)) ||
    (route.body !== undefined) !== (example !== undefined)
  )
    throw new Error("Unexpected inputs: " + key);
  const parameters: unknown[] = [];
  if (route.params)
    parameters.push({
      name: "runId",
      in: "path",
      required: true,
      schema: jsonSchema(IngestRunParamsSchema.shape.runId, "input"),
    });
  if (route.body)
    parameters.push({ name: "Content-Encoding", in: "header", schema: { type: "string", enum: ["identity", "gzip"] } });
  const responses = Object.fromEntries(
    Object.entries(route.response).map(([status, model]) => {
      const schema =
        model === ApiFailureSchema ? { $ref: "#/components/schemas/Failure" } : jsonSchema(model, "output");
      return [
        status,
        { description: STATUS_CODES[Number(status)] ?? "Response", content: { "application/json": { schema } } },
      ];
    }),
  );
  return {
    operationId,
    summary,
    parameters,
    ...(route.body
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: jsonSchema(route.body, "input"), example } },
          },
        }
      : {}),
    responses,
  };
}

export async function ingestionDocument() {
  const paths: Record<string, Record<string, ReturnType<typeof operation>>> = {};
  // The plugin requires a client for request handlers. Registration must never use one.
  const db = new Proxy({} as PrismaClient, {
    get(): never {
      throw new Error("Database access during OpenAPI generation");
    },
  });
  const app = Fastify();
  try {
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    app.addHook("onRoute", (route) => {
      for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
        if (method === "HEAD") continue;
        const path = route.url.replace(":runId", "{runId}");
        const item = (paths[path] ??= {});
        if (!route.schema || item[method.toLowerCase()]) throw new Error("Duplicate or missing schema: " + path);
        item[method.toLowerCase()] = operation(method + " " + path, route.schema);
      }
    });
    await app.register(
      ingestRoutes({ db, rateLimitStore: new MemoryRateLimitStore(), appUrl: "http://localhost:3000" }),
    );
    await app.ready();
    if (Object.values(paths).flatMap((item) => Object.keys(item)).length !== operations.size)
      throw new Error("Missing ingestion route");
    return {
      openapi: "3.1.0",
      info: {
        title: "TestPulse ingestion",
        version: "1.0.0",
        description:
          "Project-scoped ingestion only. Use the API origin. Shard indices start at 1 and cannot exceed the shard total. Use HTTP(S) CI links, well-formed Unicode without NUL and repository-relative paths (2500 UTF-8 bytes after normalization). See ingestion.md for retry, size and timeout rules.",
      },
      security: [{ projectKey: [] }],
      components: {
        securitySchemes: {
          projectKey: {
            type: "http",
            scheme: "bearer",
            description: "Project ingestion key in the Authorization header.",
          },
        },
        schemas: { Failure: jsonSchema(ApiFailureSchema, "output") },
      },
      paths,
    };
  } finally {
    await app.close();
  }
}

if (import.meta.main) {
  const doc = await ingestionDocument();
  await writeFile(
    new URL("../../../../docs/api/ingestion.openapi.json", import.meta.url),
    JSON.stringify(doc, null, 2) + "\n",
  );
}
