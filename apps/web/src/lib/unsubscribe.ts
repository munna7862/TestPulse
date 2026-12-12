import { UnsubscribeResponseSchema, type EmailCategory } from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

export interface UnsubscribeState {
  category: EmailCategory;
  unsubscribed: boolean;
}

const path = (token: string) => `/api/v1/unsubscribe?token=${encodeURIComponent(token)}`;

/** Checks an unsubscribe link without changing anything. */
export async function checkUnsubscribeLink(token: string): Promise<UnsubscribeState> {
  const response = await request({ path: path(token), schema: UnsubscribeResponseSchema, parseEnvelope: true });
  return response.data;
}

/** Stops one category of notification email for the person the link was sent to. */
export async function confirmUnsubscribe(token: string): Promise<UnsubscribeState> {
  const response = await request({
    path: path(token),
    method: "POST",
    body: {},
    schema: UnsubscribeResponseSchema,
    parseEnvelope: true,
  });
  return response.data;
}

const EMAIL_CATEGORY_LABELS: Record<EmailCategory, string> = {
  quarantine: "quarantine updates",
  mentions: "comment mentions",
  runs: "failed run digests",
};

/** Plain words for each category, as the email footer names it. */
export function emailCategoryLabel(category: EmailCategory): string {
  return EMAIL_CATEGORY_LABELS[category];
}
