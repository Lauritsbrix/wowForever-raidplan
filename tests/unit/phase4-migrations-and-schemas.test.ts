import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  consumeRuleInputSchema,
  createConsumeTemplateSchema,
} from "@/features/consumes/schemas";
import {
  linkDiscordServerSchema,
  saveReminderTemplateSchema,
  sendRaidReminderSchema,
} from "@/features/discord/schemas";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("Phase 4 SQL migration security & restricted discord_bot_runtime role contract (202612160001)", () => {
  const sql = readFileSync(
    path.join(MIGRATIONS_DIR, "202612160001_phase4_consumes_and_discord.sql"),
    "utf8",
  );
  const sqlWithoutComments = sql.replace(/--.*$/gm, "");

  it("creates restricted discord_bot_runtime role with NOINHERIT, zero table privileges, and EXECUTE only on public.discord_* RPCs", () => {
    expect(sql).toContain("discord_bot_runtime");
    expect(sql).toMatch(/NOINHERIT/i);
    expect(sql).toMatch(
      /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM discord_bot_runtime;/i,
    );
    expect(sqlWithoutComments).not.toMatch(
      /GRANT[^;]+ON\s+TABLE[^;]+TO[^;]*discord_bot_runtime/i,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.discord_claim_interaction\(/i,
    );
  });

  it("enforces strict 1:1 discord_server_id <-> guild_id and interaction_id deduplication", () => {
    expect(sql).toMatch(/guild_id\s+uuid\s+NOT\s+NULL\s+UNIQUE/i);
    expect(sql).toMatch(/discord_server_id\s+text\s+NOT\s+NULL\s+UNIQUE/i);
    expect(sql).toContain("discord_interaction_receipts");
    expect(sql).toMatch(/interaction_id\s+text\s+PRIMARY\s+KEY/i);
  });

  it("enables and forces RLS on all Phase 4 tables with SELECT-only authenticated grants and zero anon grants", () => {
    const tables = [
      "public.consume_templates",
      "public.consume_template_items",
      "public.raid_consume_rules",
      "public.raid_consume_checks",
      "public.discord_integrations",
      "public.guild_reminder_templates",
      "public.discord_interaction_receipts",
    ];

    for (const table of tables) {
      expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);
    }

    expect(sqlWithoutComments).not.toMatch(/GRANT[^;]+TO[^;]*\banon\b/i);
    expect(sqlWithoutComments).not.toMatch(
      /GRANT\s+[^;]*(INSERT|UPDATE|DELETE)[^;]*ON\s+TABLE[^;]+TO\s+authenticated/i,
    );
  });

  it("hardens all Phase 4 SECURITY DEFINER functions with search_path = public, pg_temp", () => {
    const definerMatches = sqlWithoutComments.match(/SECURITY DEFINER/g) ?? [];
    const searchPathMatches =
      sqlWithoutComments.match(/SET search_path = public, pg_temp/g) ?? [];
    expect(definerMatches.length).toBeGreaterThanOrEqual(12);
    expect(searchPathMatches.length).toBeGreaterThanOrEqual(
      definerMatches.length,
    );
  });

  it("contains zero SUPABASE_SERVICE_ROLE_KEY usage in Discord runtime code (decision 2B)", () => {
    const discordFiles = [
      ...listFiles(path.resolve(process.cwd(), "lib/discord")),
      ...listFiles(path.resolve(process.cwd(), "app/api/discord")),
    ];
    expect(discordFiles.length).toBeGreaterThan(0);
    for (const file of discordFiles) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });
});

describe("Phase 4 Zod schemas", () => {
  it("validates consume templates, rules, Discord link, and reminder payloads", () => {
    expect(
      consumeRuleInputSchema.safeParse({
        itemName: "Greater Fire Protection Potion",
        quantity: 5,
        targetClass: "",
        targetRole: "tank",
        note: "Pre-pot",
      }).success,
    ).toBe(true);

    expect(
      createConsumeTemplateSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        name: "Onyxia Standard",
        items: [{ itemName: "Health Potion", quantity: 5 }],
      }).success,
    ).toBe(true);

    expect(
      linkDiscordServerSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        discordServerId: "123456789012345678",
        channelId: "234567890123456789",
        mentionRoleId: "",
      }).success,
    ).toBe(true);

    expect(
      saveReminderTemplateSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        templateType: "raid_reminder",
        bodyTemplate: "Pull at {pull_time} for {raid_name} — {raid_link}",
      }).success,
    ).toBe(true);

    expect(
      sendRaidReminderSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        raidId: "22222222-2222-4222-8222-222222222222",
        message: "Raid starts soon!",
        mentionRole: false,
      }).success,
    ).toBe(true);
  });
});

describe("Discord personal consumes record initialization", () => {
  const definition = readdirSync(MIGRATIONS_DIR).sort()
    .map(file => readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"))
    .join("\n").split("CREATE OR REPLACE FUNCTION public.discord_get_personal_consumes_context(")
    .at(-1)!.split("$$;")[0]!;

  it("assigns the slot record even before publication", () => {
    expect(definition).not.toContain("IF v_pub_version_id IS NOT NULL THEN");
    expect(definition).toContain("WHERE s.version_id = v_pub_version_id");
  });

  it("assigns the signup record even when the published slot takes precedence", () => {
    expect(definition).not.toContain("IF v_slot.class_name IS NULL THEN");
    expect(definition).toContain("WHERE v_slot.class_name IS NULL");
    expect(definition).toContain("rs.status <> 'declined'");
  });
});
