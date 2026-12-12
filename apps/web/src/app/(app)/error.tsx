"use client";

import Link from "next/link";
import { Button } from "@testpulse/ui";
import { ErrorScreen } from "../../components/ErrorScreen";

/** Catches render errors inside the app shell, so the header and navigation stay usable. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorScreen
      title="Something went wrong"
      description="This page hit an unexpected error. Try again, or go back to your test runs."
      {...(error.digest ? { reference: error.digest } : {})}
    >
      <Button onClick={reset}>Try again</Button>
      <Button asChild variant="outline">
        <Link href="/runs">Go to test runs</Link>
      </Button>
    </ErrorScreen>
  );
}
