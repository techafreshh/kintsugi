import type React from "react";
import {
  Badge,
  ButtonLink,
  Panel,
  badgeVariant,
} from "@/components/techa/reui/kit";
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
    <Panel
      title="Notification channels"
      description="Where repair decisions and lifecycle transitions are recorded for this workspace."
      badge={<Badge variant="success-light">Audit log on</Badge>}
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      <div className="border-border min-w-0 rounded-lg border p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium">Audit log</h3>
          <Badge variant={notifications.auditLogEnabled ? "success-light" : "secondary"}>
            {notifications.auditLogEnabled ? "Always on" : "Disabled"}
          </Badge>
        </div>
        <p className="text-muted-foreground mt-1 text-pretty text-xs">
          Every capture, diagnosis, patch, approval, publish, rollback, and
          verification writes an append-only hash-chained audit event.
        </p>
        <ButtonLink
          href="/audit"
          variant="outline"
          size="sm"
          className="mt-3 w-full sm:w-auto"
        >
          Open audit log
        </ButtonLink>
      </div>
      <div className="border-border min-w-0 rounded-lg border p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium">Outbound channels</h3>
          <Badge variant="secondary">
            {channels.length === 0
              ? "No outbound channels"
              : String(channels.length)}
          </Badge>
        </div>
        {channels.length === 0 ? (
          <p className="text-muted-foreground mt-1 text-pretty text-xs">
            This deployment has no outbound notification channels configured.
            Operators review decisions on the Audit screen; no email, chat, or
            webhook delivery is enabled.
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
                <span translate="no" className="min-w-0 text-sm break-words">
                  {channelLabel(channel)}
                </span>
                <Badge
                  variant={badgeVariant(channelBadgeVariant(channel.enabled))}
                  className="font-mono"
                >
                  {channel.enabled ? "enabled" : "disabled"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
