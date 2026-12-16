"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  Calendar,
  LayoutDashboard,
  LogOut,
  Settings,
  Shield,
  Swords,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { RoleBadge } from "@/components/ui/role-badge";
import type { GuildRole } from "@/lib/auth/permissions";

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
  signOutAction: () => Promise<void>;
  children: React.ReactNode;
}

export function GuildShell({
  guild,
  role,
  user,
  signOutAction,
  children,
}: GuildShellProps) {
  const pathname = usePathname();
  const basePath = `/g/${guild.slug}`;

  const navItems = [
    {
      href: basePath,
      label: "Overview",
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
      href: `${basePath}/characters`,
      label: "Characters",
      shortLabel: "Chars",
      icon: Swords,
      active: pathname.startsWith(`${basePath}/characters`),
    },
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

  return (
    <div className="min-h-dvh pb-24 lg:flex lg:pb-0">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[#0a84ff] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-[272px] lg:shrink-0 lg:flex-col lg:border-r lg:border-white/[0.07] lg:bg-[#0e0e12]/90 lg:px-4 lg:py-5 lg:backdrop-blur-xl">
        {/* Guild Identity Card */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#16161a] p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#9d6bff]/30 to-[#0a84ff]/25 text-[#f5f5f7] ring-1 ring-white/10">
              <Shield className="h-5 w-5 text-[#c7a8ff]" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                {guild.name}
              </p>
              <p className="text-[11px] uppercase tracking-wider text-[#6e6e76]">
                {guild.region} · {guild.timezone}
              </p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-white/[0.07] pt-3">
            <RoleBadge role={role} />
            <Link
              href="/guilds"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#a1a1aa] transition-colors hover:text-[#f5f5f7]"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Switch
            </Link>
          </div>
        </div>

        {/* Navigation */}
        <nav aria-label="Guild navigation" className="mt-6 flex-1 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors",
                  item.active
                    ? "bg-white/[0.09] text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                    : "text-[#a1a1aa] hover:bg-white/[0.04] hover:text-[#f5f5f7]",
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    item.active ? "text-[#0a84ff]" : "text-[#6e6e76]",
                  )}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Account Footer */}
        <div className="mt-4 rounded-2xl border border-white/[0.07] bg-[#141418] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[#f5f5f7]">
                {user.displayName}
              </p>
              <p className="truncate font-mono text-[10px] text-[#6e6e76]">
                Discord ID {user.discordUserId}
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
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0c0c10]/85 px-4 py-3 backdrop-blur-xl lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#9d6bff]/30 to-[#0a84ff]/25 ring-1 ring-white/10">
            <Shield className="h-4 w-4 text-[#c7a8ff]" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#f5f5f7]">
              {guild.name}
            </p>
            <p className="truncate text-[11px] text-[#6e6e76]">
              {guild.region.toUpperCase()} · {user.displayName}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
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
        className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-8"
      >
        <div className="mx-auto w-full max-w-5xl">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile guild navigation"
        className="fixed inset-x-3 bottom-3 z-40 grid grid-cols-5 gap-1 rounded-[22px] border border-white/12 bg-[#16161b]/92 p-1.5 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.9)] backdrop-blur-xl lg:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "flex flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[10px] font-medium transition-colors",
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
              <span>{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
