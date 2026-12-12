import type { ReactNode } from "react";

/** Full-page message for an unknown address or an unexpected error; never shows internal details. */
export function ErrorScreen({
  code,
  title,
  description,
  reference,
  children,
}: {
  code?: string;
  title: string;
  description: string;
  reference?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby="error-screen-title"
      className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-16 text-center"
    >
      {code && <p className="font-mono text-sm font-semibold text-muted-foreground">{code}</p>}
      <h1 id="error-screen-title" className="text-2xl font-bold tracking-tight">
        {title}
      </h1>
      <p className="text-sm text-muted-foreground">{description}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">{children}</div>
      {reference && <p className="text-xs text-muted-foreground">Reference: {reference}</p>}
    </section>
  );
}
