import {
  analyzeSpecializationGroups,
  parseCharacterIdentifier,
  type RawSpecializationsPayload,
  type SpecializationAnalysis,
} from "@/lib/armory/spec-detection";
import type { SyncedGuildMemberRecord } from "@/lib/armory/guild-sync-diff";
import { getForeverClassById } from "@/lib/wow/forever-catalog";

export type ArmoryRegion = "eu" | "us" | "kr" | "tw";

export type ArmoryErrorCode =
  | "not_configured"
  | "invalid_identifier"
  | "auth_failed"
  | "not_found_or_private"
  | "rate_limited"
  | "upstream_error"
  | "invalid_payload"
  | "incomplete_roster";

export interface NormalizedBlizzardGuild {
  externalId: string;
  region: ArmoryRegion;
  slug: string;
  name: string;
  faction: string | null;
  reportedMemberCount: number | null;
}

export interface VerifiedBlizzardGuildRosterSnapshot {
  guild: NormalizedBlizzardGuild;
  members: SyncedGuildMemberRecord[];
  rankCounts: Record<number, number>;
  fetchedAt: string;
}

const GUILD_SLUG_REGEX = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;

export function parseGuildSlug(
  rawInput: string,
): { ok: true; slug: string } | { ok: false; error: string } {
  const trimmed = rawInput.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed.includes("://") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("..")
  ) {
    return {
      ok: false,
      error: "Enter a WoW Forever guild name or slug, not a URL or path.",
    };
  }

  const normalized = trimmed.replace(/\s+/g, "-");
  if (normalized.length < 2 || normalized.length > 80 || !GUILD_SLUG_REGEX.test(normalized)) {
    return {
      ok: false,
      error: "Guild slug must be 2–80 letters, digits, or single hyphens.",
    };
  }

  return { ok: true, slug: normalized };
}

export type ArmoryResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ArmoryErrorCode; message: string; status?: number };

export interface NormalizedArmoryProfile {
  externalId: string;
  region: ArmoryRegion;
  characterSlug: string;
  name: string;
  surname: string;
  level: number | null;
  className: string;
  raceName: string | null;
  faction: string | null;
  armoryGuildName: string | null;
  ruleset: string | null;
}

export interface RefreshedArmoryCharacter extends NormalizedArmoryProfile {
  observedActiveSpec: string | null;
  observedAltSpec: string | null;
  observedSpecAmbiguous: boolean;
  specializationAnalysis: SpecializationAnalysis;
  specializationsSnapshot: {
    specialization_groups: {
      is_active: boolean;
      specializations: {
        name: string;
        id: number | null;
        spent_points: number;
      }[];
    }[];
  };
  fetchedAt: string;
}

export interface ArmoryProviderOptions {
  clientId?: string;
  clientSecret?: string;
  fetchImpl?: typeof fetch;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

const REGION_HOSTS: Record<ArmoryRegion, string> = {
  eu: "https://eu.api.blizzard.com",
  us: "https://us.api.blizzard.com",
  kr: "https://kr.api.blizzard.com",
  tw: "https://tw.api.blizzard.com",
};

function readNamedField(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string" && record.name.trim().length > 0) {
      return record.name.trim();
    }
    if (typeof record.type === "string" && record.type.trim().length > 0) {
      return record.type.trim();
    }
  }
  return null;
}

function normalizeProfilePayload(
  region: ArmoryRegion,
  characterSlug: string,
  parsedFirst: string,
  parsedSurname: string,
  raw: unknown,
): ArmoryResult<NormalizedArmoryProfile> {
  if (!raw || typeof raw !== "object") {
    return {
      ok: false,
      code: "invalid_payload",
      message: "Blizzard API returned an unexpected character payload.",
    };
  }

  const record = raw as Record<string, unknown>;
  const rawId = record.id;
  const externalId =
    typeof rawId === "number" || typeof rawId === "string"
      ? String(rawId).trim()
      : "";
  const className = readNamedField(record.character_class);

  if (!externalId || !className) {
    return {
      ok: false,
      code: "invalid_payload",
      message: "Character profile response is missing required id or class.",
    };
  }

  const name = readNamedField(record.name) ?? parsedFirst;
  const surname = readNamedField(record.surname) ?? parsedSurname;
  const level =
    typeof record.level === "number" && Number.isFinite(record.level)
      ? Math.floor(record.level)
      : null;

  return {
    ok: true,
    data: {
      externalId,
      region,
      characterSlug,
      name,
      surname,
      level,
      className,
      raceName: readNamedField(record.race),
      faction: readNamedField(record.faction),
      armoryGuildName: readNamedField(record.guild),
      ruleset: readNamedField(record.ruleset),
    },
  };
}

function mapHttpFailure(status: number): ArmoryResult<never> {
  if (status === 404 || status === 403) {
    return {
      ok: false,
      code: "not_found_or_private",
      status,
      message:
        "Character was not found or has Battle.net profile sharing disabled in privacy settings.",
    };
  }
  if (status === 429) {
    return {
      ok: false,
      code: "rate_limited",
      status,
      message:
        "Blizzard Armory rate limit reached. Please wait a moment and try again.",
    };
  }
  return {
    ok: false,
    code: "upstream_error",
    status,
    message: `Blizzard Armory returned HTTP ${status}.`,
  };
}

export function isBlizzardArmoryConfigured(): boolean {
  return Boolean(
    process.env.BLIZZARD_CLIENT_ID?.trim() &&
      process.env.BLIZZARD_CLIENT_SECRET?.trim(),
  );
}

export function createArmoryProvider(options: ArmoryProviderOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  let tokenCache: CachedToken | null = null;

  async function getAccessToken(): Promise<ArmoryResult<string>> {
    if (typeof window !== "undefined") {
      throw new Error("ArmoryProvider must only run on the server.");
    }

    const clientId = (options.clientId ?? process.env.BLIZZARD_CLIENT_ID)?.trim();
    const clientSecret = (
      options.clientSecret ?? process.env.BLIZZARD_CLIENT_SECRET
    )?.trim();

    if (!clientId || !clientSecret) {
      return {
        ok: false,
        code: "not_configured",
        message:
          "Blizzard API credentials (BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET) are not configured on the server yet.",
      };
    }

    if (tokenCache && Date.now() < tokenCache.expiresAtMs) {
      return { ok: true, data: tokenCache.accessToken };
    }

    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString(
      "base64",
    );

    try {
      const response = await fetchImpl("https://oauth.battle.net/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
        cache: "no-store",
      });

      if (!response.ok) {
        return {
          ok: false,
          code: "auth_failed",
          status: response.status,
          message: `Blizzard OAuth token request failed (HTTP ${response.status}).`,
        };
      }

      const body = (await response.json()) as {
        access_token?: string;
        expires_in?: number;
      };

      if (!body.access_token) {
        return {
          ok: false,
          code: "auth_failed",
          message: "Blizzard OAuth response did not include an access token.",
        };
      }

      const ttlSeconds =
        typeof body.expires_in === "number" && body.expires_in > 120
          ? body.expires_in - 60
          : 300;
      tokenCache = {
        accessToken: body.access_token,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      };

      return { ok: true, data: body.access_token };
    } catch {
      return {
        ok: false,
        code: "upstream_error",
        message: "Network error while contacting Blizzard OAuth endpoint.",
      };
    }
  }

  async function authorizedGet(url: string): Promise<ArmoryResult<unknown>> {
    const tokenRes = await getAccessToken();
    if (!tokenRes.ok) {
      return tokenRes;
    }

    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tokenRes.data}`,
          Accept: "application/json",
        },
        cache: "no-store",
      });

      if (!response.ok) {
        return mapHttpFailure(response.status);
      }

      const json = await response.json();
      return { ok: true, data: json };
    } catch {
      return {
        ok: false,
        code: "upstream_error",
        message: "Network error while contacting Blizzard Armory API.",
      };
    }
  }

  async function lookupCharacter(params: {
    region: ArmoryRegion;
    characterSlug: string;
  }): Promise<ArmoryResult<NormalizedArmoryProfile>> {
    const parsed = parseCharacterIdentifier(params.characterSlug);
    if (!parsed.ok) {
      return {
        ok: false,
        code: "invalid_identifier",
        message: parsed.error,
      };
    }

    const host = REGION_HOSTS[params.region];
    const namespace = `profile-forever-${params.region}`;
    const url = `${host}/profile/wow/character/${encodeURIComponent(parsed.slug)}?namespace=${namespace}&locale=en_GB`;

    const res = await authorizedGet(url);
    if (!res.ok) {
      return res;
    }

    return normalizeProfilePayload(
      params.region,
      parsed.slug,
      parsed.firstName,
      parsed.surname,
      res.data,
    );
  }

  async function getSpecializations(params: {
    region: ArmoryRegion;
    characterSlug: string;
    className: string;
  }): Promise<ArmoryResult<SpecializationAnalysis>> {
    const parsed = parseCharacterIdentifier(params.characterSlug);
    if (!parsed.ok) {
      return {
        ok: false,
        code: "invalid_identifier",
        message: parsed.error,
      };
    }

    const host = REGION_HOSTS[params.region];
    const namespace = `profile-forever-${params.region}`;
    const url = `${host}/profile/wow/character/${encodeURIComponent(parsed.slug)}/specializations?namespace=${namespace}&locale=en_GB`;

    const res = await authorizedGet(url);
    if (!res.ok) {
      return res;
    }

    if (!res.data || typeof res.data !== "object") {
      return {
        ok: false,
        code: "invalid_payload",
        message: "Blizzard specializations endpoint returned invalid data.",
      };
    }

    const analysis = analyzeSpecializationGroups(
      params.className,
      res.data as RawSpecializationsPayload,
    );
    return { ok: true, data: analysis };
  }

  async function refreshCharacter(params: {
    region: ArmoryRegion;
    characterSlug: string;
  }): Promise<ArmoryResult<RefreshedArmoryCharacter>> {
    const profileRes = await lookupCharacter(params);
    if (!profileRes.ok) {
      return profileRes;
    }

    const specRes = await getSpecializations({
      region: params.region,
      characterSlug: profileRes.data.characterSlug,
      className: profileRes.data.className,
    });
    if (!specRes.ok) {
      return specRes;
    }

    const analysis = specRes.data;
    const specializationsSnapshot = {
      specialization_groups: analysis.allGroups.map((group) => ({
        is_active: group.isActive,
        specializations: group.trees.map((tree) => ({
          name: tree.name,
          id: tree.id,
          spent_points: tree.spentPoints,
        })),
      })),
    };

    return {
      ok: true,
      data: {
        ...profileRes.data,
        observedActiveSpec: analysis.activeGroup?.detectedSpec ?? null,
        observedAltSpec: analysis.alternativeGroup?.detectedSpec ?? null,
        observedSpecAmbiguous: analysis.hasAmbiguity,
        specializationAnalysis: analysis,
        specializationsSnapshot,
        fetchedAt: new Date().toISOString(),
      },
    };
  }

  async function lookupGuild(params: {
    region: ArmoryRegion;
    guildSlug: string;
  }): Promise<ArmoryResult<NormalizedBlizzardGuild>> {
    const parsed = parseGuildSlug(params.guildSlug);
    if (!parsed.ok) {
      return {
        ok: false,
        code: "invalid_identifier",
        message: parsed.error,
      };
    }

    const host = REGION_HOSTS[params.region];
    const namespace = `profile-forever-${params.region}`;
    const url = `${host}/data/wow/guild/${encodeURIComponent(parsed.slug)}?namespace=${namespace}&locale=en_GB`;

    const res = await authorizedGet(url);
    if (!res.ok) {
      return res;
    }

    if (!res.data || typeof res.data !== "object") {
      return {
        ok: false,
        code: "invalid_payload",
        message: "Blizzard guild endpoint returned an invalid payload.",
      };
    }

    const record = res.data as Record<string, unknown>;
    const rawId = record.id;
    const externalId =
      typeof rawId === "number" || typeof rawId === "string"
        ? String(rawId).trim()
        : "";
    const name = readNamedField(record.name);

    if (!externalId || !name) {
      return {
        ok: false,
        code: "invalid_payload",
        message: "Blizzard guild response is missing required id or name.",
      };
    }

    const reportedMemberCount =
      typeof record.member_count === "number" &&
      Number.isFinite(record.member_count) &&
      record.member_count >= 0
        ? Math.floor(record.member_count)
        : null;

    return {
      ok: true,
      data: {
        externalId,
        region: params.region,
        slug: parsed.slug,
        name,
        faction: readNamedField(record.faction),
        reportedMemberCount,
      },
    };
  }

  async function lookupGuildRoster(params: {
    region: ArmoryRegion;
    guildSlug: string;
    expectedMemberCount?: number | null;
  }): Promise<
    ArmoryResult<{
      members: SyncedGuildMemberRecord[];
      rankCounts: Record<number, number>;
    }>
  > {
    const parsed = parseGuildSlug(params.guildSlug);
    if (!parsed.ok) {
      return {
        ok: false,
        code: "invalid_identifier",
        message: parsed.error,
      };
    }

    const host = REGION_HOSTS[params.region];
    const namespace = `profile-forever-${params.region}`;
    const url = `${host}/data/wow/guild/${encodeURIComponent(parsed.slug)}/roster?namespace=${namespace}&locale=en_GB`;

    const res = await authorizedGet(url);
    if (!res.ok) {
      return res;
    }

    if (!res.data || typeof res.data !== "object") {
      return {
        ok: false,
        code: "invalid_payload",
        message: "Blizzard guild roster endpoint returned an invalid payload.",
      };
    }

    const record = res.data as Record<string, unknown>;
    if (!Array.isArray(record.members)) {
      return {
        ok: false,
        code: "invalid_payload",
        message: "Blizzard guild roster response is missing the members array.",
      };
    }

    const rawMembers = record.members as unknown[];
    if (
      typeof params.expectedMemberCount === "number" &&
      params.expectedMemberCount > 0 &&
      rawMembers.length === 0
    ) {
      return {
        ok: false,
        code: "incomplete_roster",
        message: `Blizzard reported ${params.expectedMemberCount} guild members, but the roster response was empty. Existing guild data was preserved.`,
      };
    }

    const members: SyncedGuildMemberRecord[] = [];
    const seenExternalIds = new Set<string>();
    const rankCounts: Record<number, number> = {};

    for (const rawEntry of rawMembers) {
      if (!rawEntry || typeof rawEntry !== "object") {
        return {
          ok: false,
          code: "invalid_payload",
          message: "Blizzard guild roster contained a malformed member entry.",
        };
      }
      const entry = rawEntry as Record<string, unknown>;
      const rank =
        typeof entry.rank === "number" &&
        Number.isInteger(entry.rank) &&
        entry.rank >= 0
          ? entry.rank
          : null;
      const charObj =
        entry.character && typeof entry.character === "object"
          ? (entry.character as Record<string, unknown>)
          : null;

      if (rank === null || !charObj) {
        return {
          ok: false,
          code: "invalid_payload",
          message:
            "Blizzard guild roster member is missing numeric rank or character details.",
        };
      }

      const rawCharId = charObj.id;
      const externalId =
        typeof rawCharId === "number" || typeof rawCharId === "string"
          ? String(rawCharId).trim()
          : "";
      const name = readNamedField(charObj.name);
      const surname = readNamedField(charObj.surname) ?? "";
      const slugRaw =
        typeof charObj.slug === "string" && charObj.slug.trim().length > 0
          ? charObj.slug.trim().toLowerCase()
          : name && surname
            ? `${name.toLowerCase()}-${surname.toLowerCase()}`
            : "";

      const classObj =
        charObj.playable_class && typeof charObj.playable_class === "object"
          ? (charObj.playable_class as Record<string, unknown>)
          : null;
      const classId =
        typeof classObj?.id === "number" && Number.isInteger(classObj.id)
          ? classObj.id
          : null;
      const className =
        getForeverClassById(classId)?.name ??
        readNamedField(charObj.playable_class) ??
        "Unknown";

      if (!externalId || !name || !slugRaw) {
        return {
          ok: false,
          code: "invalid_payload",
          message:
            "Blizzard guild roster member is missing required character id, name, or slug.",
        };
      }

      if (seenExternalIds.has(externalId)) {
        continue;
      }
      seenExternalIds.add(externalId);

      const level =
        typeof charObj.level === "number" && Number.isFinite(charObj.level)
          ? Math.floor(charObj.level)
          : null;

      members.push({
        externalId,
        characterSlug: slugRaw,
        name,
        surname,
        level,
        classId,
        className,
        raceName: readNamedField(charObj.playable_race),
        faction: readNamedField(charObj.faction),
        rank,
      });
      rankCounts[rank] = (rankCounts[rank] ?? 0) + 1;
    }

    // Safety check: detect truncated/incomplete roster vs Blizzard's reported member_count
    if (
      typeof params.expectedMemberCount === "number" &&
      params.expectedMemberCount >= 5 &&
      members.length < Math.floor(params.expectedMemberCount * 0.9)
    ) {
      return {
        ok: false,
        code: "incomplete_roster",
        message: `Incomplete guild roster detected (${members.length} returned vs ${params.expectedMemberCount} reported by Blizzard). Existing guild data was preserved.`,
      };
    }

    return {
      ok: true,
      data: { members, rankCounts },
    };
  }

  async function fetchVerifiedGuildSnapshot(params: {
    region: ArmoryRegion;
    guildSlug: string;
  }): Promise<ArmoryResult<VerifiedBlizzardGuildRosterSnapshot>> {
    const guildRes = await lookupGuild(params);
    if (!guildRes.ok) {
      return guildRes;
    }

    const rosterRes = await lookupGuildRoster({
      region: params.region,
      guildSlug: guildRes.data.slug,
      expectedMemberCount: guildRes.data.reportedMemberCount,
    });
    if (!rosterRes.ok) {
      return rosterRes;
    }

    return {
      ok: true,
      data: {
        guild: guildRes.data,
        members: rosterRes.data.members,
        rankCounts: rosterRes.data.rankCounts,
        fetchedAt: new Date().toISOString(),
      },
    };
  }

  return {
    lookupCharacter,
    getSpecializations,
    refreshCharacter,
    lookupGuild,
    lookupGuildRoster,
    fetchVerifiedGuildSnapshot,
  };
}

export const defaultArmoryProvider = createArmoryProvider();
