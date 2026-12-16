"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Calendar, Clock3, Trash2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyStateCard, ErrorBanner } from "@/components/ui/states";
import { deleteRaidTemplateAction } from "@/features/raids/actions";
import {
  CreateRaidModal,
  CreateTemplateModal,
} from "@/features/raids/create-raid-modal";
import type {
  RaidSummaryItem,
  RaidTemplateItem,
} from "@/features/raids/queries";
import { canManageRaids, type GuildRole } from "@/lib/auth/permissions";
import { getRaidCatalogEntry } from "@/lib/wow/raid-catalog";

interface RaidsListWorkspaceProps {
  guildId: string;
  guildSlug: string;
  guildTimezone: string;
  currentUserRole: GuildRole;
  raids: RaidSummaryItem[];
  templates: RaidTemplateItem[];
  loadError: string | null;
}

function formatInTz(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(iso));
  }
}

function RaidStatusBadge({ status }: { status: RaidSummaryItem["status"] }) {
  if (status === "published") return <Badge variant="success">Published</Badge>;
  if (status === "drafting") return <Badge variant="warning">Drafting</Badge>;
  if (status === "cancelled") return <Badge variant="danger">Cancelled</Badge>;
  return <Badge variant="admin">Open</Badge>;
}

export function RaidsListWorkspace({
  guildId,
  guildSlug,
  guildTimezone,
  currentUserRole,
  raids,
  templates,
  loadError,
}: RaidsListWorkspaceProps) {
  const router = useRouter();
  const canManage = canManageRaids(currentUserRole);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [deletingTemplate, setDeletingTemplate] =
    React.useState<RaidTemplateItem | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  async function handleConfirmDeleteTemplate() {
    if (!deletingTemplate) return;
    const id = deletingTemplate.id;
    setBusyId(id);
    setActionError(null);
    const res = await deleteRaidTemplateAction(guildId, id);
    if (!res.ok) {
      setActionError(res.error ?? "Could not delete template.");
    } else {
      router.refresh();
    }
    setBusyId(null);
    setDeletingTemplate(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#9d6bff]">
            Fixed Raid Catalog · 10 / 20 / 40
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
            Raids
          </h1>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            Schedule Barrow Deeps (10), Hyjal Summit (20), or Onyxia&apos;s Lair
            (40). Displayed in {guildTimezone}.
          </p>
        </div>

        {canManage ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <CreateTemplateModal guildId={guildId} />
            <CreateRaidModal
              guildId={guildId}
              guildSlug={guildSlug}
              templates={templates}
            />
          </div>
        ) : null}
      </div>

      {loadError ? (
        <ErrorBanner title="Could not load raids" message={loadError} />
      ) : null}
      {actionError ? <ErrorBanner message={actionError} /> : null}

      {/* Scheduled Raids */}
      {loadError ? null : raids.length === 0 ? (
        <EmptyStateCard
          icon={<Calendar className="h-5 w-5 text-[#9d6bff]" />}
          title="No raids scheduled yet"
          description={
            canManage
              ? "Create your first raid from the approved catalog to open signups and draft groups."
              : "Your guild officers haven't scheduled any raids yet."
          }
          action={
            canManage ? (
              <CreateRaidModal
                guildId={guildId}
                guildSlug={guildSlug}
                templates={templates}
                triggerLabel="Schedule first raid"
              />
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {raids.map((raid) => {
            const catalog = getRaidCatalogEntry(raid.raidTypeId);
            const groups = raid.size / 5;
            return (
              <Card
                key={raid.id}
                className="flex flex-col justify-between transition-colors hover:border-white/15"
              >
                <CardHeader>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="truncate">{raid.name}</CardTitle>
                      <RaidStatusBadge status={raid.status} />
                    </div>
                    <CardDescription className="mt-1 tabular-nums">
                      {catalog?.name ?? raid.raidTypeId} · {raid.size} players (
                      {groups} groups)
                    </CardDescription>
                  </div>
                </CardHeader>

                <CardContent className="space-y-2.5 text-xs text-[#a1a1aa]">
                  <p className="inline-flex items-center gap-1.5 text-[#f5f5f7]">
                    <Calendar className="h-3.5 w-3.5 text-[#0a84ff]" />
                    Starts {formatInTz(raid.startAt, guildTimezone)}
                  </p>
                  <p className="inline-flex items-center gap-1.5 text-[#a1a1aa]">
                    <Clock3 className="h-3.5 w-3.5 text-[#6e6e76]" />
                    Signup deadline{" "}
                    {formatInTz(raid.signupDeadline, guildTimezone)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Badge variant="success" className="tabular-nums">
                      <Users className="h-3 w-3" />
                      {raid.goingCount} / {raid.size} Going
                    </Badge>
                    {raid.tentativeCount > 0 ? (
                      <Badge variant="warning" className="tabular-nums">
                        {raid.tentativeCount} Tentative
                      </Badge>
                    ) : null}
                  </div>
                </CardContent>

                <CardFooter>
                  <span className="tabular-nums text-[11px] text-[#6e6e76]">
                    Rev #{raid.revision}
                    {raid.publishedRevision
                      ? ` · Published #${raid.publishedRevision}`
                      : ""}
                  </span>
                  <Button asChild size="sm">
                    <Link href={`/g/${guildSlug}/raids/${raid.id}`}>
                      Open
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      {/* Staff Templates Card */}
      {canManage && templates.length > 0 ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Reusable Raid Templates</CardTitle>
              <CardDescription>
                Templates preserve role and class requirements while keeping the
                catalog&apos;s fixed raid size.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.07]">
            {templates.map((tpl) => {
              const catalog = getRaidCatalogEntry(tpl.raidTypeId);
              const rq = tpl.constraints.roleQuotas;
              return (
                <div
                  key={tpl.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                      {tpl.name}
                    </p>
                    <p className="mt-0.5 tabular-nums text-xs text-[#a1a1aa]">
                      {catalog?.name ?? tpl.raidTypeId} ({tpl.size} players)
                      {rq
                        ? ` · ${rq.tank}T / ${rq.healer}H / ${rq.dps}D`
                        : " · No role quotas"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busyId === tpl.id}
                    onClick={() => setDeletingTemplate(tpl)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#ff6961]" />
                    Delete
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <ConfirmDialog
        open={Boolean(deletingTemplate)}
        onOpenChange={(next) => {
          if (!next) setDeletingTemplate(null);
        }}
        eyebrow="Raid Templates"
        title="Delete"
        accentWord="template?"
        description={
          deletingTemplate
            ? `Delete raid template "${deletingTemplate.name}"? Existing scheduled raids created from this template will not be affected.`
            : ""
        }
        confirmLabel="Delete template"
        busy={Boolean(deletingTemplate && busyId === deletingTemplate.id)}
        onConfirm={handleConfirmDeleteTemplate}
      />
    </div>
  );
}
