# Webhooks

Project admins can send TestPulse events to their own HTTPS endpoints (P07-S05). Webhooks are managed under
`/api/v1/projects/:projectId/webhooks` ([REST API](../api/rest-api.md)).

## What a delivery looks like

Each delivery is a `POST` with a JSON body:

```json
{ "id": "0193…", "type": "run.failed", "createdAt": "2026-12-12T06:00:00.000Z", "data": { … } }
```

`id` is the event ID: it is the same on every retry, so use it to ignore duplicates. A test event has the type
`webhook.test`.

| Header | Value |
| --- | --- |
| `X-TestPulse-Event` | The event type |
| `X-TestPulse-Delivery` | The delivery ID (one per event and webhook) |
| `X-TestPulse-Timestamp` | Unix seconds when this attempt was signed |
| `X-TestPulse-Signature` | `v1=` and the hex HMAC-SHA256 of `<timestamp>.<raw body>`, keyed with the whole `whsec_…` secret |

Any 2xx answer counts as delivered. Anything else, a redirect, or no answer within 10 seconds is a failed attempt.
TestPulse tries 5 times in all, waiting 1 minute, 5 minutes, 30 minutes and 2 hours between attempts.

## Verifying the signature

Compute the HMAC over the raw request body before parsing it, compare in constant time, and refuse old timestamps:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function isFromTestPulse(secret, headers, rawBody, toleranceSeconds = 300) {
  const timestamp = Number(headers["x-testpulse-timestamp"]);
  if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false;
  const expected = Buffer.from(`v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`);
  const actual = Buffer.from(String(headers["x-testpulse-signature"] ?? ""));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
```

After a secret rotation the old secret stops verifying with the next attempt.

## Network rules

- Only HTTPS URLs with a public domain name are accepted: no IP literals, credentials or local names such as
  `localhost`, `.local` or `.internal`.
- At connect time every address the name resolves to must be public. Private, loopback, link-local, cloud metadata,
  shared and multicast ranges (IPv4 and IPv6, including IPv4-mapped addresses) are refused, so a name that later
  points inside a network still can't be reached.
- Redirects are not followed, and only the first 16 KB of a response is read.

## Events

| Type | Sent when | `data` |
| --- | --- | --- |
| `run.failed` / `run.recovered` | A run finishes failed, or passes after a failed run on its branch | `runId`, `runNumber`, `status`, `branch`, `commitSha`, `ciProvider`, `total`, `passed`, `failed`, `skipped`, `flaky`, `durationMs` |
| `test.flaky_detected` | A test becomes suspected or flaky (recoveries are not sent) | `testCaseId`, `testTitle`, `titlePath`, `previousState`, `flakyState`, `flakyScore` |
| `quarantine.created` / `quarantine.closed` | A test is quarantined, or its quarantine is resolved or dismissed | `quarantineId`, `status`, `slaDueAt`, `testCaseId`, `testTitle`, `titlePath` |
| `quarantine.sla_warning` / `quarantine.sla_escalated` / `quarantine.overdue` | A quarantine reaches 80%, 100% or 200% of its SLA | Same as above |

Quarantine reasons, notes and people are never sent. Only active webhooks that subscribed to the type receive it.

## Failures, the delivery log and redelivery

- After 20 failed attempts in a row the webhook is turned off and the project's admins get an in-app notification.
  Its pending deliveries wait; turning it back on resumes them and starts the count again.
- `GET …/webhooks/:id/deliveries` lists deliveries newest first (`limit` up to 100, `cursor` for the next page) with
  the last attempt's status, response code, latency and error. Deliveries are kept for 30 days.
- `POST …/deliveries/:deliveryId/redeliver` sends a finished delivery again with the same event ID and body.

## Settings page

Owners and admins manage webhooks at **Settings → Webhooks**: add an endpoint and pick its events, copy the signing
secret (shown once, with a verification snippet), turn a webhook off or on, send a test event, rotate the secret,
delete it, and read its latest 20 deliveries with a **Send again** button for finished ones. Members and viewers see a
note that only owners and admins can manage webhooks.
