"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Notification } from "@testpulse/shared";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@testpulse/ui";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import {
  markAllNotificationsRead,
  markNotificationRead,
  notificationAge,
  notificationBellLabel,
  notificationsQueryKey,
  readNotifications,
  safeNotificationHref,
  unreadBadgeText,
} from "../lib/notifications";
import { onNotificationHint } from "../lib/notification-hints";

const REFRESH_MS = 60_000;

function NotificationRow({ notification, onOpen }: { notification: Notification; onOpen: () => void }) {
  const unread = notification.readAt === null;
  const href = safeNotificationHref(notification.linkPath);
  const content = (
    <span className="flex w-full flex-col gap-0.5">
      <span className={unread ? "font-semibold" : "font-normal"}>
        {unread && <span className="sr-only">Unread: </span>}
        {notification.title}
      </span>
      <span className="text-xs text-muted-foreground">{notification.body}</span>
      <span className="text-xs text-muted-foreground">{notificationAge(notification.createdAt, new Date())}</span>
    </span>
  );
  return (
    <DropdownMenuItem asChild={Boolean(href)} onSelect={onOpen} className="items-start whitespace-normal">
      {href ? (
        <Link href={href} prefetch={false}>
          {content}
        </Link>
      ) : (
        content
      )}
    </DropdownMenuItem>
  );
}

/**
 * The header bell (P07-S01 tasks 2 and 4–7): unread badge, the latest notifications, mark read and click-through.
 * A `notification:new` hint from the page's live connection refetches at once; the one-minute refresh covers pages
 * without one and missed hints.
 */
export function NotificationBell() {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: notificationsQueryKey,
    queryFn: ({ signal }) => readNotifications(signal),
    refetchInterval: REFRESH_MS,
    retry: false,
  });
  const refresh = () => client.invalidateQueries({ queryKey: notificationsQueryKey });
  useEffect(
    () => onNotificationHint(() => void client.invalidateQueries({ queryKey: notificationsQueryKey })),
    [client],
  );
  const readOne = useMutation({ mutationFn: markNotificationRead, onSettled: refresh });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSettled: refresh });
  const unread = list.data?.meta.unreadCount ?? 0;
  const badge = unreadBadgeText(unread);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="sm" variant="ghost" aria-label={notificationBellLabel(unread)} className="relative">
          <Bell className="h-4 w-4 text-muted-foreground" />
          {badge && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground"
            >
              {badge}
            </span>
          )}
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>Notifications</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={unread === 0 || readAll.isPending}
          onSelect={(event) => {
            event.preventDefault();
            readAll.mutate();
          }}
        >
          Mark all read
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {list.isPending ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">Loading notifications…</p>
        ) : list.isError ? (
          <>
            <p className="px-2 pt-3 text-sm text-destructive">Couldn’t load notifications.</p>
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault();
                void list.refetch();
              }}
            >
              Retry notifications
            </DropdownMenuItem>
          </>
        ) : list.data.data.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">You’re all caught up.</p>
        ) : (
          list.data.data.map((notification) => (
            <NotificationRow
              key={notification.id}
              notification={notification}
              onOpen={() => {
                if (notification.readAt === null) readOne.mutate(notification.id);
              }}
            />
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
