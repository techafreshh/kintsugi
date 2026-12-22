import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { channelBadgeVariant, channelLabel } from "./format";
import type { SettingsNotifications } from "./types";

/** Always-on audit log plus the honest outbound notification channel state. */
export function NotificationsCard({
  notifications,
}: {
  notifications: SettingsNotifications;
}): React.ReactElement {
  const channels = notifications.channels;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Notification channels
          </CardTitle>
          <Badge variant="success" size="sm">
            Audit log on
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Where repair decisions and lifecycle transitions are recorded for
          this workspace.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-4 pt-0">
        <div className="min-w-0 rounded-lg border border-border p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium text-foreground">Audit log</h3>
            <Badge
              variant={notifications.auditLogEnabled ? "success" : "secondary"}
              size="sm"
            >
              {notifications.auditLogEnabled ? "Always on" : "Disabled"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-pretty text-muted-foreground">
            Every capture, diagnosis, patch, approval, publish, rollback, and
            verification writes an append-only hash-chained audit event.
          </p>
          <Link
            href="/audit"
            className={buttonVariants({
              variant: "outline",
              size: "sm",
              className: "mt-3 w-full sm:w-auto",
            })}
          >
            Open audit log
          </Link>
        </div>
        <div className="min-w-0 rounded-lg border border-border p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium text-foreground">
              Outbound channels
            </h3>
            <Badge variant="secondary" size="sm">
              {channels.length === 0 ? "No outbound channels" : `${channels.length}`}
            </Badge>
          </div>
          {channels.length === 0 ? (
            <p className="mt-1 text-xs text-pretty text-muted-foreground">
              This deployment has no outbound notification channels configured.
              Operators review decisions on the Audit screen; no email, chat,
              or webhook delivery is enabled.
            </p>
          ) : (
            <ul
              className="mt-2 flex min-w-0 flex-col gap-1.5"
              aria-label="Outbound notification channels"
            >
              {channels.map((channel) => (
                <li
                  key={channel.name}
                  className="flex min-w-0 flex-wrap items-center gap-2"
                >
                  <span
                    translate="no"
                    className="min-w-0 break-words text-sm text-foreground"
                  >
                    {channelLabel(channel)}
                  </span>
                  <Badge
                    variant={channelBadgeVariant(channel.enabled)}
                    size="sm"
                    className="font-mono"
                  >
                    {channel.enabled ? "enabled" : "disabled"}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardPanel>
    </Card>
  );
}
