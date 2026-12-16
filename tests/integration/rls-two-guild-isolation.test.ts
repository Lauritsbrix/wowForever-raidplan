import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { CHARACTERS_SELECT_QUERY } from "@/features/characters/queries";
import { generateInviteToken, hashInviteToken } from "@/lib/auth/invites";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const hasSupabaseIntegrationEnv = Boolean(
  supabaseUrl && supabasePublishableKey && supabaseServiceRoleKey,
);

describe.skipIf(!hasSupabaseIntegrationEnv)(
  "Phase 1 permissions, RLS two-guild isolation & transactional RPCs (real Dev Supabase)",
  () => {
    it("blocks anon access, enforces least-privilege table grants, isolates Guild A and Guild B, prevents privilege escalation, and performs atomic ownership transfer & deletion", async () => {
      const admin = createClient(supabaseUrl!, supabaseServiceRoleKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const anonClient = createClient(supabaseUrl!, supabasePublishableKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      // 0. Unauthenticated (anon) access MUST fail on all tables and privileged RPCs
      for (const table of [
        "profiles",
        "guilds",
        "guild_members",
        "guild_invites",
        "audit_log",
        "characters",
        "character_snapshots",
        "raid_types",
        "raid_templates",
        "raids",
        "raid_signups",
        "raid_roster_versions",
        "raid_slots",
        "consume_templates",
        "consume_template_items",
        "raid_consume_rules",
        "raid_consume_checks",
        "discord_integrations",
        "guild_reminder_templates",
        "discord_interaction_receipts",
      ]) {
        const res = await anonClient.from(table).select("*").limit(1);
        expect(res.error).not.toBeNull();
      }
      const anonRpc = await anonClient.rpc("create_guild_with_owner", {
        p_name: "Anon Guild",
        p_slug: `anon-${Date.now()}`,
        p_region: "eu",
        p_timezone: "Europe/Copenhagen",
      });
      expect(anonRpc.error).not.toBeNull();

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

        const discordIdA = `9000000000000001${suffix.slice(-4)}`;
        const discordIdB = `9000000000000002${suffix.slice(-4)}`;

        // 1. Authenticated profile upsert (SELECT/INSERT/UPDATE allowed; DELETE & discord_user_id mutation denied)
        expect(
          (
            await clientA
              .from("profiles")
              .upsert(
                {
                  user_id: userAId,
                  discord_user_id: discordIdA,
                  display_name: "Owner A",
                },
                { onConflict: "user_id" },
              )
              .select("user_id, discord_user_id, display_name")
              .single()
          ).error,
        ).toBeNull();

        expect(
          (
            await clientB
              .from("profiles")
              .upsert(
                {
                  user_id: userBId,
                  discord_user_id: discordIdB,
                  display_name: "Owner B",
                },
                { onConflict: "user_id" },
              )
              .select("user_id, discord_user_id, display_name")
              .single()
          ).error,
        ).toBeNull();

        // Legitimate display_name update succeeds
        expect(
          (
            await clientA
              .from("profiles")
              .update({ display_name: "Owner Alpha" })
              .eq("user_id", userAId)
          ).error,
        ).toBeNull();

        // Attempting to change immutable discord_user_id fails
        const spoofDiscordId = await clientA
          .from("profiles")
          .update({ discord_user_id: "999999999999999999" })
          .eq("user_id", userAId);
        expect(spoofDiscordId.error).not.toBeNull();

        // Direct DELETE on profiles is denied by least-privilege grants
        const deleteOwnProfile = await clientA
          .from("profiles")
          .delete()
          .eq("user_id", userAId);
        expect(deleteOwnProfile.error).not.toBeNull();

        // Cross-user profile read before sharing a guild returns empty
        const readProfileBAsA = await clientA
          .from("profiles")
          .select("user_id")
          .eq("user_id", userBId);
        expect(readProfileBAsA.data).toEqual([]);

        // 2. Direct table INSERT on guilds is denied; must use create_guild_with_owner RPC
        const directGuildInsert = await clientA.from("guilds").insert({
          name: "Bypass Guild",
          slug: `bypass-${suffix}`,
          region: "eu",
          timezone: "Europe/Copenhagen",
          owner_id: userAId,
        });
        expect(directGuildInsert.error).not.toBeNull();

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

        // 3. Two-guild read & write isolation
        const readBAsA = await clientA
          .from("guilds")
          .select("id")
          .eq("id", guildBId);
        expect(readBAsA.error).toBeNull();
        expect(readBAsA.data).toEqual([]);

        const readBMembersAsA = await clientA
          .from("guild_members")
          .select("user_id")
          .eq("guild_id", guildBId);
        expect(readBMembersAsA.error).toBeNull();
        expect(readBMembersAsA.data).toEqual([]);

        // Direct self-promotion / guild hijack blocked at table grant + RLS level
        const selfPromote = await clientB.from("guild_members").insert({
          guild_id: guildAId,
          user_id: userBId,
          role: "owner",
        });
        expect(selfPromote.error).not.toBeNull();

        // 4. Invite User B into Guild A as raider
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

        // 5. Raider cannot view invites or audit_log or mutate settings or escalate role
        const invitesAsRaider = await clientB
          .from("guild_invites")
          .select("id")
          .eq("guild_id", guildAId);
        expect(invitesAsRaider.error).toBeNull();
        expect(invitesAsRaider.data).toEqual([]);

        const auditAsRaider = await clientB
          .from("audit_log")
          .select("id")
          .eq("guild_id", guildAId);
        expect(auditAsRaider.error).toBeNull();
        expect(auditAsRaider.data).toEqual([]);

        const updateAsRaider = await clientB.rpc("update_guild_settings", {
          p_guild_id: guildAId,
          p_name: "Hijacked",
          p_region: "eu",
          p_timezone: "UTC",
        });
        expect(updateAsRaider.error).not.toBeNull();

        const escalateAsRaider = await clientB.rpc("update_member_role", {
          p_guild_id: guildAId,
          p_target_user_id: userBId,
          p_new_role: "admin",
        });
        expect(escalateAsRaider.error).not.toBeNull();

        // 5b. Phase 2 characters: raider registers pending character, duplicate claim blocked,
        //     cross-guild isolation holds, owner approves claim, refresh failure preserves snapshot
        const raiderChar = await clientB.rpc("register_guild_character", {
          p_guild_id: guildAId,
          p_external_id: "990001",
          p_region: "eu",
          p_character_slug: "aldric-dawnblade",
          p_name: "Aldric",
          p_surname: "Dawnblade",
          p_level: 60,
          p_class_name: "Paladin",
          p_race_name: "Human",
          p_faction: "Alliance",
          p_armory_guild_name: "Guild Alpha",
          p_ruleset: "PvP",
          p_main_spec: "Retribution",
          p_off_spec: "Protection",
          p_observed_active_spec: "Retribution",
          p_observed_alt_spec: "Protection",
          p_observed_spec_ambiguous: false,
          p_specializations_json: { specialization_groups: [] },
        });
        expect(raiderChar.error).toBeNull();
        expect(raiderChar.data.claim_status).toBe("pending");
        const charId = raiderChar.data.id as string;

        // Raider cannot approve their own claim
        const selfApprove = await clientB.rpc("review_character_claim", {
          p_guild_id: guildAId,
          p_character_id: charId,
          p_decision: "approved",
        });
        expect(selfApprove.error).not.toBeNull();

        // Owner approves claim
        const approveChar = await clientA.rpc("review_character_claim", {
          p_guild_id: guildAId,
          p_character_id: charId,
          p_decision: "approved",
        });
        expect(approveChar.error).toBeNull();
        expect(approveChar.data.claim_status).toBe("approved");

        // PostgREST characters query with explicit characters_user_id_fkey hint returns character (no HTTP 300)
        const listCharsA = await clientA
          .from("characters")
          .select(CHARACTERS_SELECT_QUERY)
          .eq("guild_id", guildAId);
        expect(listCharsA.error).toBeNull();
        expect(listCharsA.data).toHaveLength(1);

        // Duplicate claim of same external_id in same guild is rejected
        const duplicateClaim = await clientA.rpc("register_guild_character", {
          p_guild_id: guildAId,
          p_external_id: "990001",
          p_region: "eu",
          p_character_slug: "aldric-dawnblade",
          p_name: "Aldric",
          p_surname: "Dawnblade",
          p_level: 60,
          p_class_name: "Paladin",
          p_race_name: "Human",
          p_faction: "Alliance",
          p_armory_guild_name: "Guild Alpha",
          p_ruleset: "PvP",
          p_main_spec: "Retribution",
          p_off_spec: null,
          p_observed_active_spec: "Retribution",
          p_observed_alt_spec: null,
          p_observed_spec_ambiguous: false,
          p_specializations_json: { specialization_groups: [] },
        });
        expect(duplicateClaim.error).not.toBeNull();

        // Sync failure preserves existing character name, specs, and fetched_at
        const originalFetchedAt = approveChar.data.fetched_at as string;
        const failedSync = await clientB.rpc("record_character_sync_failure", {
          p_guild_id: guildAId,
          p_character_id: charId,
          p_error_message: "Blizzard API temporary 503",
        });
        expect(failedSync.error).toBeNull();
        expect(failedSync.data.sync_status).toBe("error");
        expect(failedSync.data.main_spec).toBe("Retribution");
        expect(failedSync.data.fetched_at).toBe(originalFetchedAt);

        // A role update must persist both the audit actor and the notification actor.
        const roleUpdate = await clientB.rpc("update_character_specs_and_roles", {
          p_guild_id: guildAId,
          p_character_id: charId,
          p_main_spec: "Retribution",
          p_main_spec_id: 184,
          p_main_role: "dps",
          p_off_spec: "Protection",
          p_off_spec_id: 267,
          p_off_role: "tank",
        });
        expect(roleUpdate.error).toBeNull();
        const audit = await clientA.from("audit_log").select("actor_id")
          .eq("guild_id", guildAId).eq("entity_id", charId)
          .eq("action", "character.role_updated").single();
        expect(audit.error).toBeNull();
        expect(audit.data?.actor_id).toBe(userBId);
        const notice = await clientA.from("guild_notifications").select("actor_user_id")
          .eq("guild_id", guildAId).eq("entity_id", charId).eq("category", "character_role_changed").single();
        expect(notice.error).toBeNull();
        expect(notice.data?.actor_user_id).toBe(userBId);

        // 5c. Phase 3 raids: catalog automatic size, signup, draft hidden from raider, optimistic concurrency, publish visible
        const raidStart = new Date(Date.now() + 86_400_000).toISOString();
        const raidDeadline = new Date(Date.now() + 43_200_000).toISOString();

        const createdRaid = await clientA.rpc("create_raid", {
          p_guild_id: guildAId,
          p_raid_type_id: "barrow_deeps",
          p_template_id: null,
          p_name: "Barrow Deeps Test",
          p_description: null,
          p_start_at: raidStart,
          p_signup_deadline: raidDeadline,
          p_constraints_json: { roleQuotas: null, classConstraints: {} },
        });
        expect(createdRaid.error).toBeNull();
        expect(createdRaid.data.size).toBe(10);
        const raidAId = createdRaid.data.id as string;

        // Raider B signs up with approved Paladin character
        const signupB = await clientB.rpc("upsert_raid_signup", {
          p_guild_id: guildAId,
          p_raid_id: raidAId,
          p_character_id: charId,
          p_status: "going",
          p_allow_offspec: true,
          p_note: null,
        });
        expect(signupB.error).toBeNull();

        // Owner A saves draft revision 2
        const draftSave = await clientA.rpc("save_raid_draft_roster", {
          p_guild_id: guildAId,
          p_raid_id: raidAId,
          p_expected_revision: 1,
          p_slots_json: [
            {
              slotIndex: 0,
              characterId: charId,
              assignedSpec: "Retribution",
              assignedRole: "dps",
              locked: true,
            },
          ],
        });
        expect(draftSave.error).toBeNull();

        // Stale revision conflict MUST be rejected
        const staleSave = await clientA.rpc("save_raid_draft_roster", {
          p_guild_id: guildAId,
          p_raid_id: raidAId,
          p_expected_revision: 1,
          p_slots_json: [],
        });
        expect(staleSave.error?.message).toContain("REVISION_CONFLICT");

        // Raider B cannot see unpublished draft versions via RLS
        const draftAsRaider = await clientB
          .from("raid_roster_versions")
          .select("id")
          .eq("raid_id", raidAId);
        expect(draftAsRaider.data).toEqual([]);

        // Owner A publishes revision 3 -> Raider B now sees published version
        const published = await clientA.rpc("publish_raid_roster", {
          p_guild_id: guildAId,
          p_raid_id: raidAId,
          p_expected_revision: 2,
        });
        expect(published.error).toBeNull();

        const pubAsRaider = await clientB
          .from("raid_roster_versions")
          .select("id, state")
          .eq("raid_id", raidAId);
        expect(pubAsRaider.data).toHaveLength(1);
        expect(pubAsRaider.data?.[0]?.state).toBe("published");

        // 6. Owner promotes User B to officer; Officer can read audit_log/invites but cannot transfer or delete
        expect(
          (
            await clientA.rpc("update_member_role", {
              p_guild_id: guildAId,
              p_target_user_id: userBId,
              p_new_role: "officer",
            })
          ).error,
        ).toBeNull();

        const auditAsOfficer = await clientB
          .from("audit_log")
          .select("id")
          .eq("guild_id", guildAId);
        expect(auditAsOfficer.error).toBeNull();
        expect((auditAsOfficer.data ?? []).length).toBeGreaterThan(0);

        const deleteAsOfficer = await clientB.rpc("delete_guild", {
          p_guild_id: guildAId,
          p_confirm_name: "Guild Alpha",
        });
        expect(deleteAsOfficer.error).not.toBeNull();

        const removeOwnerAsOfficer = await clientB.rpc("remove_guild_member", {
          p_guild_id: guildAId,
          p_target_user_id: userAId,
        });
        expect(removeOwnerAsOfficer.error).not.toBeNull();

        // 7. Owner cannot leave without transfer/delete
        const ownerLeave = await clientA.rpc("leave_guild", {
          p_guild_id: guildAId,
        });
        expect(ownerLeave.error).not.toBeNull();

        // 8. Atomic ownership transfer (User A -> admin, User B -> owner)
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
        expect(rolesAfterTransfer.error).toBeNull();
        expect(rolesAfterTransfer.data).toEqual(
          expect.arrayContaining([
            { user_id: userAId, role: "admin" },
            { user_id: userBId, role: "owner" },
          ]),
        );

        // Former owner (now admin) can no longer delete guild
        const deleteAsFormerOwner = await clientA.rpc("delete_guild", {
          p_guild_id: guildAId,
          p_confirm_name: "Guild Alpha",
        });
        expect(deleteAsFormerOwner.error).not.toBeNull();

        // 9. New Owner deletes Guild A with exact confirmation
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
        expect(readDeleted.error).toBeNull();
        expect(readDeleted.data).toEqual([]);
      } finally {
        if (userAId) await admin.auth.admin.deleteUser(userAId);
        if (userBId) await admin.auth.admin.deleteUser(userBId);
      }
    });
  },
);
