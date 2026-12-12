"use client";

import { ErrorScreen } from "../components/ErrorScreen";
import "./globals.css";

/** Last-resort boundary when the root layout itself fails; it replaces the whole document. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <main>
          <ErrorScreen
            title="Something went wrong"
            description="TestPulse couldn’t load. Try again in a moment."
            {...(error.digest ? { reference: error.digest } : {})}
          >
            <button
              type="button"
              onClick={reset}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              Try again
            </button>
          </ErrorScreen>
        </main>
      </body>
    </html>
  );
}
