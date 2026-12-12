import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@testpulse/ui";
import { ErrorScreen } from "../components/ErrorScreen";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main>
      <ErrorScreen
        code="404"
        title="Page not found"
        description="The address may be mistyped, or the page may have moved or been removed."
      >
        <Button asChild>
          <Link href="/runs">Go to test runs</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/">Home</Link>
        </Button>
      </ErrorScreen>
    </main>
  );
}
