import type { FlakyState } from "@testpulse/shared";
import { StatusBadge } from "@testpulse/ui";

/** A case classification. Kept separate from the outcome of any individual execution. */
export function FlakyBadge({ state }: { state: FlakyState | undefined }) {
  if (!state || state === "STABLE") return null;
  return <StatusBadge size="sm" status="flaky" label={state === "FLAKY" ? "Confirmed flaky" : "Suspected flaky"} />;
}
