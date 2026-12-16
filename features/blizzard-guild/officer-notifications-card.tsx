"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Check, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { dismissGuildNotificationAction } from "@/features/blizzard-guild/actions";
import type { OfficerNotificationItem } from "@/features/blizzard-guild/queries";

interface OfficerNotificationsCardProps {
  guildId: string;
  guildSlug: string;
  notifications: OfficerNotificationItem[];
  pendingClaimCount: number;
}

function formatUtc(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

function getNotificationHref(
  guildSlug: string,
  item: OfficerNotificationItem,
): string | null {
  if (item.raidId) {
    return `/g/${guildSlug}/raids/${item.raidId}`;
  }
  if (
    item.category === "claim_requested" ||
    item.category === "main_change_requested" ||
    item.category === "character_role_changed" ||
    item.category === "rank_eligibility_lost"
  ) {
    return `/g/${guildSlug}/characters`;
  }
  if (item.category === "guild_sync_issue") {
    return `/g/${guildSlug}/settings`;
  }
  return null;
}

export function OfficerNotificationsCard({
  guildId,
  guildSlug,
  notifications,
  pendingClaimCount,
}: OfficerNotificationsCardProps) {
  const router = useRouter();
  const [busyId, setBusyId] = React.useState<string | null>(null);

  async function handleDismiss(notificationId: string) {
    setBusyId(notificationId);
    await dismissGuildNotificationAction({ guildId, notificationId });
    setBusyId(null);
    router.refresh();
  }

  if (notifications.length === 0 && pendingClaimCount === 0) {
    return null;
  }

  return (
    <Card className="border-[#9d6bff]/25">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#9d6bff]" />
          <div>
            <CardTitle className="text-sm">Officer Action Center</CardTitle>
            <CardDescription>
              Guild-scoped alerts for pending character claims, main changes,
              role updates, and Blizzard guild sync issues.
            </CardDescription>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {pendingClaimCount > 0 ? (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/g/${guildSlug}/characters`}>
                Review {pendingClaimCount} pending{" "}
                {pendingClaimCount === 1 ? "claim" : "claims"}
              </Link>
            </Button>
          ) : null}
          <Badge variant="admin" className="tabular-nums">
            {notifications.length} active
          </Badge>
        </div>
      </CardHeader>

      {notifications.length > 0 ? (
        <CardContent className="divide-y divide-white/[0.07]">
          {notifications.map((item) => {
            const href = getNotificationHref(guildSlug, item);
            const isWarning =
              item.category === "guild_sync_issue" ||
              item.category === "rank_eligibility_lost" ||
              item.category === "withdrawal" ||
              item.category === "replacement_dm_failed" ||
              item.category === "discord_publish_failed";

            return (
              <div
                key={item.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-[#f5f5f7]">
                      {item.title}
                    </p>
                    <Badge variant={isWarning ? "warning" : "neutral"}>
                      {item.category.replace(/_/g, " ")}
                    </Badge>
                    <span className="tabular-nums text-[10px] text-[#8a8a94]">
                      {formatUtc(item.createdAt)} UTC
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#a1a1aa]">{item.body}</p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {href ? (
                    <Button asChild size="sm" variant="ghost">
                      <Link href={href}>
                        Open
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Dismiss notification: ${item.title}`}
                    disabled={busyId === item.id}
                    onClick={() => handleDismiss(item.id)}
                  >
                    <Check className="h-3.5 w-3.5 text-[#5ee17d]" />
                    Dismiss
                  </Button>
                </div>
              </div>
            );
          })}
        </CardContent>
      ) : null}
    </Card>
  );
}
