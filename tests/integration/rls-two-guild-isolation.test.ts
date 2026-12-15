import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { generateInviteToken, hashInviteToken } from "@/lib/auth/invites";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const hasSupabaseIntegrationEnv = Boolean(
  supabaseUrl && supabasePublishableKey && supabaseServiceRoleKey,
);

describe.skipIf(!hasSupabaseIntegrationEnv)(
  "Phase 1 RLS two-guild isolation & transactional RPCs (real Dev Supabase)",
  () => {
    it("isolates Guild A and Guild B, blocks privilege escalation, and performs atomic ownership transfer & deletion", async () => {
      const admin = createClient(supabaseUrl!, supabaseServiceRoleKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const emailA = `phase1-owner-a-${suffix}@example.test`;
      const emailB = `phase1-owner-b-${suffix}@example.test`;
      const password = `TestPass!${suffix}`;

      let userAId: string | undefined;
      let userBId: string | undefined;

      try {
        const resA = await admin.auth.admin.createUser({
          email: emailA,
          password,
          email_confirm: true,
        });
        const resB = await admin.auth.admin.createUser({
          email: emailB,
          password,
          email_confirm: true,
        });

        expect(resA.error).toBeNull();
        expect(resB.error).toBeNull();
        userAId = resA.data.user!.id;
        userBId = resB.data.user!.id;

        const clientA = createClient(supabaseUrl!, supabasePublishableKey!, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const clientB = createClient(supabaseUrl!, supabasePublishableKey!, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

        expect(
          (await clientA.auth.signInWithPassword({ email: emailA, password }))
            .error,
        ).toBeNull();
        expect(
          (await clientB.auth.signInWithPassword({ email: emailB, password }))
            .error,
        ).toBeNull();

        // Create profiles via RLS self-insert policy
        expect(
          (
            await clientA.from("profiles").insert({
              user_id: userAId,
              discord_user_id: `9000000000000001${suffix.slice(-4)}`,
              display_name: "Owner A",
            })
          ).error,
        ).toBeNull();
        expect(
          (
            await clientB.from("profiles").insert({
              user_id: userBId,
              discord_user_id: `9000000000000002${suffix.slice(-4)}`,
              display_name: "Owner B",
            })
          ).error,
        ).toBeNull();

        // Create Guild A and Guild B atomically
        const guildARes = await clientA.rpc("create_guild_with_owner", {
          p_name: "Guild Alpha",
          p_slug: `guild-alpha-${suffix}`,
          p_region: "eu",
          p_timezone: "Europe/Copenhagen",
        });
        const guildBRes = await clientB.rpc("create_guild_with_owner", {
          p_name: "Guild Beta",
          p_slug: `guild-beta-${suffix}`,
          p_region: "eu",
          p_timezone: "Europe/Copenhagen",
        });
        expect(guildARes.error).toBeNull();
        expect(guildBRes.error).toBeNull();

        const guildAId = guildARes.data.id as string;
        const guildBId = guildBRes.data.id as string;

        // 1. Two-guild read isolation: User A cannot see Guild B
        const readBAsA = await clientA
          .from("guilds")
          .select("id")
          .eq("id", guildBId);
        expect(readBAsA.data).toEqual([]);

        // 2. Direct write / self-promotion blocked by RLS
        const selfPromote = await clientB.from("guild_members").insert({
          guild_id: guildAId,
          user_id: userBId,
          role: "owner",
        });
        expect(selfPromote.error).not.toBeNull();

        // 3. Invite User B into Guild A as raider
        const rawToken = generateInviteToken();
        const inviteCreate = await clientA.rpc("create_guild_invite", {
          p_guild_id: guildAId,
          p_token_hash: hashInviteToken(rawToken),
          p_label: "Integration Test",
          p_expires_at: new Date(Date.now() + 3600_000).toISOString(),
          p_max_uses: 1,
        });
        expect(inviteCreate.error).toBeNull();

        const redeem = await clientB.rpc("redeem_guild_invite", {
          p_token_hash: hashInviteToken(rawToken),
        });
        expect(redeem.error).toBeNull();

        // 4. Raider cannot view invites or audit_log or mutate settings
        const invitesAsRaider = await clientB
          .from("guild_invites")
          .select("id")
          .eq("guild_id", guildAId);
        expect(invitesAsRaider.data).toEqual([]);

        const updateAsRaider = await clientB.rpc("update_guild_settings", {
          p_guild_id: guildAId,
          p_name: "Hijacked",
          p_region: "eu",
          p_timezone: "UTC",
        });
        expect(updateAsRaider.error).not.toBeNull();

        // 5. Promote User B to officer; Officer still cannot transfer or delete
        expect(
          (
            await clientA.rpc("update_member_role", {
              p_guild_id: guildAId,
              p_target_user_id: userBId,
              p_new_role: "officer",
            })
          ).error,
        ).toBeNull();

        const deleteAsOfficer = await clientB.rpc("delete_guild", {
          p_guild_id: guildAId,
          p_confirm_name: "Guild Alpha",
        });
        expect(deleteAsOfficer.error).not.toBeNull();

        // 6. Owner cannot leave without transfer/delete
        const ownerLeave = await clientA.rpc("leave_guild", {
          p_guild_id: guildAId,
        });
        expect(ownerLeave.error).not.toBeNull();

        // 7. Atomic ownership transfer (User A -> admin, User B -> owner)
        expect(
          (
            await clientA.rpc("transfer_guild_ownership", {
              p_guild_id: guildAId,
              p_new_owner_user_id: userBId,
            })
          ).error,
        ).toBeNull();

        const rolesAfterTransfer = await clientB
          .from("guild_members")
          .select("user_id, role")
          .eq("guild_id", guildAId);
        expect(rolesAfterTransfer.data).toEqual(
          expect.arrayContaining([
            { user_id: userAId, role: "admin" },
            { user_id: userBId, role: "owner" },
          ]),
        );

        // 8. New Owner deletes Guild A with exact confirmation
        expect(
          (
            await clientB.rpc("delete_guild", {
              p_guild_id: guildAId,
              p_confirm_name: "Guild Alpha",
            })
          ).error,
        ).toBeNull();

        const readDeleted = await clientB
          .from("guilds")
          .select("id")
          .eq("id", guildAId);
        expect(readDeleted.data).toEqual([]);
      } finally {
        if (userAId) await admin.auth.admin.deleteUser(userAId);
        if (userBId) await admin.auth.admin.deleteUser(userBId);
      }
    });
  },
);
