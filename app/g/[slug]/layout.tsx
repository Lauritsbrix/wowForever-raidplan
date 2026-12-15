import { GuildShell } from "@/components/layout/guild-shell";
import { signOutAction } from "@/features/auth/actions";
import { requireGuildContext } from "@/lib/auth/session";

export default async function GuildLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { guild, role, profile } = await requireGuildContext(slug);

  return (
    <GuildShell
      guild={guild}
      role={role}
      user={{
        displayName: profile.display_name,
        discordUserId: profile.discord_user_id,
      }}
      signOutAction={signOutAction}
    >
      {children}
    </GuildShell>
  );
}
