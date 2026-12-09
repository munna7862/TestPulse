export function LivePollingNotice() {
  return (
    <p role="status" className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      Live connection unavailable. Checking for updates every 5 seconds.
    </p>
  );
}
