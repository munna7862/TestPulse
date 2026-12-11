"use client";

import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@testpulse/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { checkUnsubscribeLink, confirmUnsubscribe, emailCategoryLabel, type UnsubscribeState } from "@/lib/unsubscribe";

function Message({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return (
    <Card className="shadow-lg border-surface-border text-center">
      <CardHeader className="space-y-2">
        <CardTitle as="h1" className="text-2xl font-bold">
          {title}
        </CardTitle>
        <CardDescription className="text-base">{description}</CardDescription>
      </CardHeader>
      {children}
    </Card>
  );
}

/**
 * Landing page for the unsubscribe link in notification email (P07-S02 task 5). Opening it only checks the link;
 * the person confirms with a button, so link scanners never unsubscribe anyone. Security email cannot be stopped.
 */
function UnsubscribeContent() {
  const token = useSearchParams().get("token")?.trim() ?? "";
  const [link, setLink] = useState<UnsubscribeState | "invalid" | null>(null);
  const [confirm, setConfirm] = useState<"idle" | "pending" | "done" | "failed">("idle");

  useEffect(() => {
    if (token === "") return;
    let active = true;
    checkUnsubscribeLink(token).then(
      (state) => active && setLink(state),
      () => active && setLink("invalid"),
    );
    return () => {
      active = false;
    };
  }, [token]);

  const submit = () => {
    setConfirm("pending");
    confirmUnsubscribe(token).then(
      () => setConfirm("done"),
      () => setConfirm("failed"),
    );
  };

  if (token === "" || link === "invalid") {
    return (
      <Message
        title="This link doesn’t work"
        description="The unsubscribe link is incomplete or no longer valid. Open the link from your most recent TestPulse email."
      >
        <CardFooter>
          <Button asChild variant="outline" className="w-full">
            <Link href="/login">Go to sign in</Link>
          </Button>
        </CardFooter>
      </Message>
    );
  }
  if (link === null) {
    return <Message title="Checking your link" description="One moment while we check this unsubscribe link." />;
  }

  const label = emailCategoryLabel(link.category);
  if (confirm === "done") {
    return (
      <Message
        title="You’re unsubscribed"
        description={`You won’t get email about ${label} any more. You’ll still see them in the notification bell, and account emails like password resets still arrive.`}
      />
    );
  }
  return (
    <Message
      title={`Stop email about ${label}?`}
      description="You’ll still see these in the notification bell. Account emails like password resets and invitations always arrive."
    >
      <CardContent>
        {confirm === "failed" && (
          <p
            role="alert"
            className="p-3 text-sm rounded-md bg-status-failed-bg text-status-failed border border-status-failed/20"
          >
            We couldn’t unsubscribe you just now. Please try again.
          </p>
        )}
      </CardContent>
      <CardFooter>
        <Button className="w-full" disabled={confirm === "pending"} onClick={submit}>
          {confirm === "pending" ? "Unsubscribing…" : "Unsubscribe"}
        </Button>
      </CardFooter>
    </Message>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense
      fallback={<Message title="Checking your link" description="One moment while we check this unsubscribe link." />}
    >
      <UnsubscribeContent />
    </Suspense>
  );
}
