import type { z } from "zod";
import { ApiError } from "./api-error";

export function invalidCursor(): ApiError {
  return new ApiError(400, "The pagination cursor is invalid.", "VALIDATION_ERROR");
}

export function decodePageCursor<T>(cursor: string, schema: z.ZodType<T>): T {
  try {
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.toString("base64url") !== cursor) throw invalidCursor();
    return schema.parse(JSON.parse(bytes.toString("utf8")));
  } catch {
    throw invalidCursor();
  }
}

export function encodePageCursor(cursor: object): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}
