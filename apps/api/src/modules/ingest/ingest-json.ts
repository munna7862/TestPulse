import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ApiError } from "../../lib/api-error";

const unzip = promisify(gunzip);

export function registerIngestJsonParser(app: FastifyInstance): void {
  const parseJson = app.getDefaultJsonParser("error", "error");
  app.removeContentTypeParser("application/json");
  // Fastify caps the encoded body. zlib also caps the decoded body at the route's own limit.
  app.addContentTypeParser<Buffer>(
    "application/json",
    { parseAs: "buffer" },
    async (request: FastifyRequest, payload: Buffer) => {
      const encoding = request.headers["content-encoding"]?.toLowerCase();
      let json = payload;
      if (encoding === "gzip") {
        try {
          json = await unzip(payload, { maxOutputLength: request.routeOptions.bodyLimit });
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE") {
            throw new ApiError(413, "Decoded request body is too large.", "PAYLOAD_TOO_LARGE");
          }
          throw new ApiError(400, "Invalid gzip request body.", "VALIDATION_ERROR");
        }
      } else if (encoding && encoding !== "identity") {
        throw new ApiError(400, "Unsupported request encoding.", "VALIDATION_ERROR");
      }
      return await new Promise<unknown>((resolve, reject) => {
        const parsing = parseJson(request, json.toString("utf8"), (error, value: unknown) => {
          if (error) reject(error);
          else resolve(value);
        });
        if (parsing) parsing.then(resolve, reject);
      });
    },
  );
}
