import type { TenantTransaction } from "@testpulse/db";
import { ApiError } from "../../lib/api-error";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";

export async function assertIngestKeyActive(
  tx: TenantTransaction,
  ctx: ApiKeyRequestContext,
  now: Date,
): Promise<void> {
  const key = await tx.apiKey.findFirst({
    where: {
      id: ctx.apiKeyId,
      orgId: ctx.orgId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true },
  });
  if (!key) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");
}
