import type React from "react";
import Notifications3 from "@/components/techa/app-ui/notifications/Notifications3";
import { toTBadgeVariant } from "@/components/techa/kit";
import { channelBadgeVariant, channelLabel } from "./format";
import type { SettingsNotifications } from "./types";

/** Always-on audit log plus the honest outbound notification channel state (Teacha `Notifications3`). */
export function NotificationsCard({
  notifications,
}: {
  notifications: SettingsNotifications;
}): React.ReactElement {
  return (
    <Notifications3
      auditLogEnabled={notifications.auditLogEnabled}
      channels={notifications.channels.map((channel) => ({
        name: channel.name,
        label: channelLabel(channel),
        enabled: channel.enabled,
        tone: toTBadgeVariant(channelBadgeVariant(channel.enabled)),
      }))}
    />
  );
}
