"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  ArrowUpRight,
  Calendar,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Settings,
  Shield,
  Swords,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { RoleBadge } from "@/components/ui/role-badge";
import { isStaffRole, type GuildRole } from "@/lib/auth/permissions";

interface NextRaidShortcut {
  id: string;
  name: string;
  startAt: string;
  size: number;
}

interface GuildShellProps {
  guild: {
    id: string;
    name: string;
    slug: string;
    region: string;
    timezone: string;
  };
  role: GuildRole;
  user: {
    displayName: string;
    discordUserId: string;
  };
  nextRaid?: NextRaidShortcut | null;
  signOutAction: () => Promise<void>;
  children: React.ReactNode;
}

function formatShortDate(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(new Date(iso));
  }
}

export function GuildShell({
  guild,
  role,
  user,
  nextRaid = null,
  signOutAction,
  children,
}: GuildShellProps) {
  const pathname = usePathname();
  const basePath = `/g/${guild.slug}`;
  const isStaff = isStaffRole(role);
  const [moreOpenPath, setMoreOpenPath] = React.useState<string | null>(null);
  const mobileMoreOpen = moreOpenPath === pathname;

  const workspaceItems = [
    {
      href: basePath,
      label: "Dashboard",
      shortLabel: "Home",
      icon: LayoutDashboard,
      active: pathname === basePath,
    },
    {
      href: `${basePath}/raids`,
      label: "Raids",
      shortLabel: "Raids",
      icon: Calendar,
      active: pathname.startsWith(`${basePath}/raids`),
    },
    {
      href: `${basePath}/consumes`,
      label: "Consumes",
      shortLabel: "Consumes",
      icon: FlaskConical,
      active: pathname.startsWith(`${basePath}/consumes`),
    },
    {
      href: `${basePath}/characters`,
      label: "Characters",
      shortLabel: "Chars",
      icon: Swords,
      active: pathname.startsWith(`${basePath}/characters`),
    },
  ];

  const guildItems = [
    {
      href: `${basePath}/members`,
      label: "Members",
      shortLabel: "Members",
      icon: Users,
      active: pathname.startsWith(`${basePath}/members`),
    },
    {
      href: `${basePath}/settings`,
      label: "Settings",
      shortLabel: "Settings",
      icon: Settings,
      active: pathname.startsWith(`${basePath}/settings`),
    },
  ];

  const guildGroupActive = guildItems.some((item) => item.active);

  return (
    <div className="min-h-dvh pb-24 lg:flex lg:pb-0">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[#0a84ff] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-[264px] lg:shrink-0 lg:flex-col lg:border-r lg:border-white/[0.07] lg:bg-[#0e0e12]/95 lg:px-3.5 lg:py-4 lg:backdrop-blur-xl">
        {/* Guild Identity Card */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#16161a] p-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#9d6bff]/30 to-[#0a84ff]/25 text-[#f5f5f7] ring-1 ring-white/10">
              <Shield className="h-4.5 w-4.5 text-[#c7a8ff]" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                {guild.name}
              </p>
              <p className="truncate text-[11px] uppercase tracking-wider text-[#8a8a94]">
                {guild.region} · {guild.timezone}
              </p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-white/[0.07] pt-2.5">
            <RoleBadge role={role} />
            <Link
              href="/guilds"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#a1a1aa] transition-colors hover:bg-white/[0.05] hover:text-[#f5f5f7]"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Switch
            </Link>
          </div>
        </div>

        {/* Next Upcoming Raid Quick Jump */}
        {nextRaid ? (
          <Link
            href={`${basePath}/raids/${nextRaid.id}`}
            className={cn(
              "mt-3 block rounded-2xl border px-3.5 py-2.5 transition-colors",
              pathname === `${basePath}/raids/${nextRaid.id}`
                ? "border-[#0a84ff]/45 bg-[#0a84ff]/12"
                : "border-white/[0.08] bg-[#141419] hover:border-white/15 hover:bg-[#191920]",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0a84ff]">
                Next Raid · {nextRaid.size}p
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#8a8a94]" />
            </div>
            <p className="mt-0.5 truncate text-xs font-semibold text-[#f5f5f7]">
              {nextRaid.name}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-[#8a8a94]">
              {formatShortDate(nextRaid.startAt, guild.timezone)}
            </p>
          </Link>
        ) : null}

        {/* Grouped Navigation */}
        <nav
          aria-label="Guild navigation"
          className="mt-4 flex-1 space-y-5 overflow-y-auto pr-0.5"
        >
          <div>
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6e6e76]">
              Raiding
            </p>
            <div className="space-y-0.5">
              {workspaceItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                      item.active
                        ? "bg-white/[0.09] text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                        : "text-[#a1a1aa] hover:bg-white/[0.04] hover:text-[#f5f5f7]",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        item.active ? "text-[#0a84ff]" : "text-[#8a8a94]",
                      )}
                    />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between px-3 pb-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6e6e76]">
                {isStaff ? "Guild & Officer" : "Guild"}
              </p>
              {isStaff ? (
                <span className="rounded-full bg-[#9d6bff]/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#c7a8ff]">
                  Staff
                </span>
              ) : null}
            </div>
            <div className="space-y-0.5">
              {guildItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                      item.active
                        ? "bg-white/[0.09] text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                        : "text-[#a1a1aa] hover:bg-white/[0.04] hover:text-[#f5f5f7]",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        item.active ? "text-[#0a84ff]" : "text-[#8a8a94]",
                      )}
                    />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Account Footer */}
        <div className="mt-3 rounded-2xl border border-white/[0.07] bg-[#141418] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[#f5f5f7]">
                {user.displayName}
              </p>
              <p className="truncate font-mono text-[10px] text-[#8a8a94]">
                Discord {user.discordUserId}
              </p>
            </div>
            <form action={signOutAction}>
              <button
                type="submit"
                aria-label="Sign out"
                title="Sign out"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#a1a1aa] transition-colors hover:bg-white/10 hover:text-[#f5f5f7]"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Mobile / Tablet Sticky Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0c0c10]/90 px-3.5 py-2.5 backdrop-blur-xl lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href={basePath}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#9d6bff]/30 to-[#0a84ff]/25 ring-1 ring-white/10"
            aria-label={`${guild.name} dashboard`}
          >
            <Shield className="h-4 w-4 text-[#c7a8ff]" />
          </Link>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#f5f5f7]">
              {guild.name}
            </p>
            <p className="truncate text-[11px] text-[#8a8a94]">
              {guild.region.toUpperCase()} · {user.displayName}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/guilds"
            aria-label="Switch guild"
            title="Switch guild"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-[#a1a1aa] hover:text-[#f5f5f7]"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </Link>
          <RoleBadge role={role} />
          <form action={signOutAction}>
            <button
              type="submit"
              aria-label="Sign out"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-[#a1a1aa] hover:text-[#f5f5f7]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main
        id="main-content"
        className="min-w-0 flex-1 px-3.5 py-5 sm:px-6 lg:px-8 lg:py-7"
      >
        <div className="mx-auto w-full max-w-6xl">{children}</div>
      </main>

      {/* Mobile Secondary Navigation Sheet ("More": Members, Settings, Next Raid) */}
      {mobileMoreOpen ? (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs lg:hidden"
          onClick={() => setMoreOpenPath(null)}
        >
          <div
            role="dialog"
            aria-label="More guild navigation"
            className="fixed inset-x-3 bottom-20 z-50 rounded-3xl border border-white/12 bg-[#16161b] p-4 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.95)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#8a8a94]">
                Guild Navigation
              </p>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMoreOpenPath(null)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.06] text-[#a1a1aa] hover:text-[#f5f5f7]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              {nextRaid ? (
                <Link
                  href={`${basePath}/raids/${nextRaid.id}`}
                  className="flex items-center justify-between rounded-2xl border border-[#0a84ff]/30 bg-[#0a84ff]/10 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#0a84ff]">
                      Next Raid · {nextRaid.size}p
                    </p>
                    <p className="truncate font-semibold text-[#f5f5f7]">
                      {nextRaid.name}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-[#0a84ff]" />
                </Link>
              ) : null}
              {guildItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium",
                      item.active
                        ? "bg-white/10 text-[#f5f5f7]"
                        : "bg-white/[0.03] text-[#d4d4dc] hover:bg-white/[0.06]",
                    )}
                  >
                    <Icon className="h-4 w-4 text-[#0a84ff]" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Mobile Compact Bottom Navigation */}
      <nav
        aria-label="Mobile guild navigation"
        className="fixed inset-x-3 bottom-3 z-40 grid grid-cols-5 gap-1 rounded-[22px] border border-white/12 bg-[#16161b]/95 p-1.5 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.9)] backdrop-blur-xl lg:hidden"
      >
        {workspaceItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "flex min-w-0 flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[10px] font-medium transition-colors",
                item.active
                  ? "bg-white/10 text-[#f5f5f7]"
                  : "text-[#8e8e98] hover:text-[#f5f5f7]",
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4",
                  item.active ? "text-[#0a84ff]" : "text-[#8e8e98]",
                )}
              />
              <span className="truncate">{item.shortLabel}</span>
            </Link>
          );
        })}
        <button
          type="button"
          aria-expanded={mobileMoreOpen}
          aria-label="Members and Settings menu"
          onClick={() => setMoreOpenPath((cur) => (cur === pathname ? null : pathname))}
          className={cn(
            "flex min-w-0 flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[10px] font-medium transition-colors",
            guildGroupActive || mobileMoreOpen
              ? "bg-white/10 text-[#f5f5f7]"
              : "text-[#8e8e98] hover:text-[#f5f5f7]",
          )}
        >
          <MoreHorizontal
            className={cn(
              "h-4 w-4",
              guildGroupActive || mobileMoreOpen
                ? "text-[#0a84ff]"
                : "text-[#8e8e98]",
            )}
          />
          <span className="truncate">Guild</span>
        </button>
      </nav>
    </div>
  );
}
