"use client";

import { can, type NotificationPreference, type OrgRole } from "@testpulse/shared";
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
  notificationDefaultsQueryKey,
  notificationPreferencesQueryKey,
  readNotificationDefaults,
  readNotificationPreferences,
  saveNotificationDefaults,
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
        <ProjectNotificationSettings
          key={w.activeProject.id}
          projectId={w.activeProject.id}
          projectName={w.activeProject.name}
          role={w.activeProject.role}
        />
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

function ProjectNotificationSettings({
  projectId,
  projectName,
  role,
}: {
  projectId: string;
  projectName: string;
  role: OrgRole;
}) {
  const client = useQueryClient();
  return (
    <>
      <ChannelCard
        kind="yours"
        title={projectName}
        description="Turn a channel off to stop that kind of notification there. Account email, such as password resets and invitations, always arrives."
        queryKey={notificationPreferencesQueryKey(projectId)}
        read={(signal) => readNotificationPreferences(projectId, signal)}
        save={(changes) => saveNotificationPreferences(projectId, changes)}
        savedMessage="Your notification settings are saved."
      />
      {can(role, "notificationDefaults.manage") ? (
        <ChannelCard
          kind="project"
          title="Project defaults"
          description={`Members of ${projectName} who haven’t chosen for a notification follow these settings.`}
          queryKey={notificationDefaultsQueryKey(projectId)}
          read={(signal) => readNotificationDefaults(projectId, signal)}
          save={(changes) => saveNotificationDefaults(projectId, changes)}
          savedMessage="The project defaults are saved."
          onSaved={() => void client.invalidateQueries({ queryKey: notificationPreferencesQueryKey(projectId) })}
        />
      ) : null}
    </>
  );
}

type PreferencesResponse = { success: true; data: NotificationPreference[] };

function ChannelCard({
  kind,
  title,
  description,
  queryKey,
  read,
  save: saveChanges,
  savedMessage,
  onSaved,
}: {
  kind: "yours" | "project";
  title: string;
  description: string;
  queryKey: readonly unknown[];
  read: (signal: AbortSignal) => Promise<PreferencesResponse>;
  save: (changes: NotificationPreference[]) => Promise<PreferencesResponse>;
  savedMessage: string;
  onSaved?: () => void;
}) {
  const client = useQueryClient();
  const query = useQuery({ queryKey, queryFn: ({ signal }) => read(signal), retry: false });
  const [draft, setDraft] = React.useState<NotificationPreference[] | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const saved = query.data?.data;
  const current = draft ?? saved ?? [];
  const changes = saved ? changedPreferences(saved, current) : [];

  const save = useMutation({
    mutationFn: () => saveChanges(changes),
    onSuccess: (response) => {
      client.setQueryData(queryKey, response);
      setDraft(null);
      setMessage(savedMessage);
      onSaved?.();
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
          {kind === "yours" ? "We couldn’t load your notification settings." : "We couldn’t load the project defaults."}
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
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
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
                          aria-label={`${kind === "project" ? "Project default, " : ""}${CHANNEL_LABELS[channel]}: ${names.label}`}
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
          <Button
            type="submit"
            disabled={!changes.length || save.isPending}
            aria-label={kind === "project" ? "Save project defaults" : undefined}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {save.isError ? (
            <p role="alert" className="text-sm text-status-failed">
              {kind === "yours"
                ? "We couldn’t save your notification settings. Please try again."
                : "We couldn’t save the project defaults. Please try again."}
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
