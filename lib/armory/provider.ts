import {
  analyzeSpecializationGroups,
  parseCharacterIdentifier,
  type RawSpecializationsPayload,
  type SpecializationAnalysis,
} from "@/lib/armory/spec-detection";

export type ArmoryRegion = "eu" | "us" | "kr" | "tw";

export type ArmoryErrorCode =
  | "not_configured"
  | "invalid_identifier"
  | "auth_failed"
  | "not_found_or_private"
  | "rate_limited"
  | "upstream_error"
  | "invalid_payload";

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

  return {
    lookupCharacter,
    getSpecializations,
    refreshCharacter,
  };
}

export const defaultArmoryProvider = createArmoryProvider();
