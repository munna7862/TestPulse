"use client";

import type { NotificationPreference } from "@testpulse/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@testpulse/ui";
import * as React from "react";
import {
  CHANNEL_LABELS,
  changedPreferences,
  NOTIFICATION_TYPE_LABELS,
  notificationPreferencesQueryKey,
  readNotificationPreferences,
  saveNotificationPreferences,
  toggleChannel,
} from "../../../../lib/notification-preferences";
import { useWorkspace } from "../../../../providers/WorkspaceProvider";

const CHANNELS = ["IN_APP", "EMAIL"] as const;

export default function NotificationSettingsPage() {
  const w = useWorkspace();
  const loadingWorkspace = w.orgsStatus === "loading" || (w.activeOrg && w.projectsStatus === "loading");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Notifications</h1>
        <p className="text-sm text-muted-foreground">
          Choose where you hear about each kind of notification in the active project. These choices are yours alone.
        </p>
      </div>
      {loadingWorkspace ? (
        <LoadingBlock />
      ) : w.activeProject ? (
        <PreferencesCard key={w.activeProject.id} projectId={w.activeProject.id} projectName={w.activeProject.name} />
      ) : (
        <EmptyState title="No project selected" description="Pick or create a project to choose its notifications." />
      )}
    </div>
  );
}

function LoadingBlock() {
  return (
    <div className="space-y-3">
      <span className="sr-only" role="status">
        Loading notification settings
      </span>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function PreferencesCard({ projectId, projectName }: { projectId: string; projectName: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: notificationPreferencesQueryKey(projectId),
    queryFn: ({ signal }) => readNotificationPreferences(projectId, signal),
    retry: false,
  });
  const [draft, setDraft] = React.useState<NotificationPreference[] | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const saved = query.data?.data;
  const current = draft ?? saved ?? [];
  const changes = saved ? changedPreferences(saved, current) : [];

  const save = useMutation({
    mutationFn: () => saveNotificationPreferences(projectId, changes),
    onSuccess: (response) => {
      client.setQueryData(notificationPreferencesQueryKey(projectId), response);
      setDraft(null);
      setMessage("Your notification settings are saved.");
    },
    onError: () => setMessage(null),
  });

  if (query.isPending) return <LoadingBlock />;
  if (query.isError) {
    return (
      <div className="space-y-3">
        <p
          role="alert"
          className="rounded-md border border-status-failed/20 bg-status-failed-bg p-3 text-sm text-status-failed"
        >
          We couldn’t load your notification settings.
        </p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <Card>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (changes.length && !save.isPending) save.mutate();
        }}
      >
        <CardHeader>
          <CardTitle>{projectName}</CardTitle>
          <CardDescription>
            Turn a channel off to stop that kind of notification there. Account email, such as password resets and
            invitations, always arrives.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Notification</TableHead>
                {CHANNELS.map((channel) => (
                  <TableHead key={channel} scope="col" className="w-24 text-center">
                    {CHANNEL_LABELS[channel]}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {current.map((item) => {
                const names = NOTIFICATION_TYPE_LABELS[item.eventType];
                return (
                  <TableRow key={item.eventType}>
                    <TableCell>
                      <div className="font-medium text-foreground">{names.label}</div>
                      <div className="text-xs text-muted-foreground">{names.hint}</div>
                    </TableCell>
                    {CHANNELS.map((channel) => (
                      <TableCell key={channel} className="text-center">
                        <Checkbox
                          aria-label={`${CHANNEL_LABELS[channel]}: ${names.label}`}
                          checked={item.channels.includes(channel)}
                          onCheckedChange={(checked) => {
                            setMessage(null);
                            setDraft(toggleChannel(current, item.eventType, channel, checked === true));
                          }}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!changes.length || save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {save.isError ? (
            <p role="alert" className="text-sm text-status-failed">
              We couldn’t save your notification settings. Please try again.
            </p>
          ) : null}
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
