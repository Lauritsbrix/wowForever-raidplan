import { isValidRaidSize, type RaidSize } from "@/lib/wow/raid-catalog";
import {
  resolveEffectiveSpecRole,
  resolveVerifiedSpecRole,
  type RaidRole,
  type SpecRoleResolver,
} from "@/lib/wow/spec-roles";

export interface RoleQuotas {
  tank: number;
  healer: number;
  dps: number;
}

export interface ClassConstraint {
  min?: number;
  max?: number;
}

export interface RaidConstraints {
  roleQuotas: RoleQuotas | null;
  classConstraints: Record<string, ClassConstraint>;
}

export interface DraftSignupInput {
  signupId: string;
  userId: string;
  characterId: string;
  characterName: string;
  className: string;
  mainSpec: string;
  offSpec: string | null;
  confirmedMainRole?: RaidRole | null;
  confirmedOffRole?: RaidRole | null;
  claimStatus: "pending" | "approved" | "rejected" | "released";
  signupStatus: "going" | "tentative" | "declined";
  allowOffspec: boolean;
  signedAt: string;
}

export interface DraftLockedSlot {
  slotIndex: number;
  characterId: string;
  userId: string;
  characterName: string;
  className: string;
  mainSpec: string;
  offSpec: string | null;
  assignedSpec: string;
  assignedRole: RaidRole | null;
}

export interface DraftRosterSlot {
  slotIndex: number;
  groupIndex: number;
  characterId: string | null;
  userId: string | null;
  characterName: string | null;
  className: string | null;
  mainSpec: string | null;
  offSpec: string | null;
  assignedSpec: string | null;
  assignedRole: RaidRole | null;
  usedOffspec: boolean;
  locked: boolean;
}

export type BenchReason =
  | "raid_full"
  | "role_quota_full"
  | "class_max_reached"
  | "unverified_spec_role"
  | "tentative_reserve"
  | "character_not_approved"
  | "user_already_assigned"
  | "declined";

export interface BenchEntry {
  signupId: string;
  userId: string;
  characterId: string;
  characterName: string;
  className: string;
  mainSpec: string;
  offSpec: string | null;
  mainRole?: RaidRole | null;
  offRole?: RaidRole | null;
  signupStatus: "going" | "tentative" | "declined";
  allowOffspec: boolean;
  signedAt: string;
  reason: BenchReason;
}

export type UnmetRequirement =
  | {
      type: "role_shortage";
      role: RaidRole;
      required: number;
      assigned: number;
      missing: number;
    }
  | {
      type: "class_min_shortage";
      className: string;
      required: number;
      assigned: number;
      missing: number;
    };

export interface DraftResult {
  slots: DraftRosterSlot[];
  bench: BenchEntry[];
  unmetRequirements: UnmetRequirement[];
}

export interface DraftInput {
  raidSize: RaidSize;
  constraints: RaidConstraints;
  signups: DraftSignupInput[];
  lockedSlots: DraftLockedSlot[];
  specRoleResolver?: SpecRoleResolver;
}

interface CandidateOption {
  spec: string;
  role: RaidRole | null;
  bucket: RaidRole | "any";
  isOffspec: boolean;
}

interface EligibleCandidate {
  signup: DraftSignupInput;
  classKey: string;
  signedAtMs: number;
  options: CandidateOption[];
}

interface FlowEdge {
  to: number;
  rev: number;
  cap: number;
  cost: number; // strictly 0 for main-spec/structural edges, 1 for accepted off-spec edges (never arbitrary weights)
  candidateIdx?: number;
  option?: CandidateOption;
}

function compareSignupsDeterministically(
  a: DraftSignupInput,
  b: DraftSignupInput,
): number {
  const timeA = Date.parse(a.signedAt);
  const timeB = Date.parse(b.signedAt);
  if (timeA !== timeB) {
    return timeA - timeB;
  }
  const idDiff = a.signupId.localeCompare(b.signupId);
  if (idDiff !== 0) {
    return idDiff;
  }
  return a.characterId.localeCompare(b.characterId);
}

function normalizeClassConstraints(
  raw: Record<string, ClassConstraint> | undefined,
): Record<string, ClassConstraint> {
  const out: Record<string, ClassConstraint> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim().toLowerCase();
    if (!key) continue;
    out[key] = {
      min: typeof v.min === "number" && v.min > 0 ? Math.floor(v.min) : undefined,
      max: typeof v.max === "number" && v.max >= 0 ? Math.floor(v.max) : undefined,
    };
  }
  return out;
}

/**
 * Pure, deterministic raid drafting engine.
 * - Zero weighted scoring, zero hidden class priorities, zero ilvl.
 * - Uses exact augmenting-path constraint matching (0-1 BFS / SPFA on tiny residual graph)
 *   so an earlier flex player never greedily blocks a required tank/healer or class minimum.
 * - Preference order: preserve locks -> satisfy class minimums & maximize filled role slots
 *   -> minimize off-spec usage (main spec before accepted off spec) -> earlier signedAt -> stable ID.
 */
export function draftRaidRoster(input: DraftInput): DraftResult {
  const { raidSize, constraints } = input;
  if (!isValidRaidSize(raidSize)) {
    throw new Error(`Unsupported raid size: ${String(raidSize)}`);
  }

  const resolver = input.specRoleResolver ?? resolveVerifiedSpecRole;
  const classConstraints = normalizeClassConstraints(
    constraints.classConstraints,
  );
  const roleQuotas = constraints.roleQuotas;

  // 1. Initialize empty slots (5 per group)
  const slots: DraftRosterSlot[] = Array.from({ length: raidSize }, (_, idx) => ({
    slotIndex: idx,
    groupIndex: Math.floor(idx / 5),
    characterId: null,
    userId: null,
    characterName: null,
    className: null,
    mainSpec: null,
    offSpec: null,
    assignedSpec: null,
    assignedRole: null,
    usedOffspec: false,
    locked: false,
  }));

  const lockedUserIds = new Set<string>();
  const lockedRoleCounts: Record<RaidRole, number> = {
    tank: 0,
    healer: 0,
    dps: 0,
  };
  const lockedClassCounts: Record<string, number> = {};

  // 2. Place locked slots verbatim
  for (const lock of [...input.lockedSlots].sort(
    (a, b) => a.slotIndex - b.slotIndex,
  )) {
    if (lock.slotIndex < 0 || lock.slotIndex >= raidSize) {
      continue;
    }
    if (lockedUserIds.has(lock.userId)) {
      continue;
    }
    lockedUserIds.add(lock.userId);
    const resolvedRole =
      lock.assignedRole ?? resolver(lock.className, lock.assignedSpec);

    slots[lock.slotIndex] = {
      slotIndex: lock.slotIndex,
      groupIndex: Math.floor(lock.slotIndex / 5),
      characterId: lock.characterId,
      userId: lock.userId,
      characterName: lock.characterName,
      className: lock.className,
      mainSpec: lock.mainSpec,
      offSpec: lock.offSpec,
      assignedSpec: lock.assignedSpec,
      assignedRole: resolvedRole,
      usedOffspec:
        lock.assignedSpec.toLowerCase() !== lock.mainSpec.toLowerCase(),
      locked: true,
    };

    if (resolvedRole) {
      lockedRoleCounts[resolvedRole] += 1;
    }
    const cKey = lock.className.trim().toLowerCase();
    lockedClassCounts[cKey] = (lockedClassCounts[cKey] ?? 0) + 1;
  }

  const openSlotIndices = slots
    .filter((s) => s.characterId === null)
    .map((s) => s.slotIndex);

  // 3. Sort signups deterministically and partition eligible vs non-eligible
  const sortedSignups = [...input.signups].sort(compareSignupsDeterministically);
  const bench: BenchEntry[] = [];
  const eligible: EligibleCandidate[] = [];
  const seenEligibleUsers = new Set<string>(lockedUserIds);

  const makeBenchEntry = (
    signup: DraftSignupInput,
    reason: BenchReason,
  ): BenchEntry => ({
    signupId: signup.signupId,
    userId: signup.userId,
    characterId: signup.characterId,
    characterName: signup.characterName,
    className: signup.className,
    mainSpec: signup.mainSpec,
    offSpec: signup.offSpec,
    mainRole: resolveEffectiveSpecRole({
      confirmedRole: signup.confirmedMainRole,
      className: signup.className,
      specName: signup.mainSpec,
      resolver,
    }),
    offRole: signup.offSpec
      ? resolveEffectiveSpecRole({
          confirmedRole: signup.confirmedOffRole,
          className: signup.className,
          specName: signup.offSpec,
          resolver,
        })
      : null,
    signupStatus: signup.signupStatus,
    allowOffspec: signup.allowOffspec,
    signedAt: signup.signedAt,
    reason,
  });

  for (const signup of sortedSignups) {
    if (signup.signupStatus === "declined") {
      bench.push(makeBenchEntry(signup, "declined"));
      continue;
    }
    if (seenEligibleUsers.has(signup.userId)) {
      bench.push(makeBenchEntry(signup, "user_already_assigned"));
      continue;
    }
    if (signup.signupStatus === "tentative") {
      bench.push(makeBenchEntry(signup, "tentative_reserve"));
      continue;
    }
    if (signup.claimStatus !== "approved") {
      bench.push(makeBenchEntry(signup, "character_not_approved"));
      continue;
    }

    const classKey = signup.className.trim().toLowerCase();
    const options: CandidateOption[] = [];

    if (roleQuotas === null) {
      // No role quotas configured -> fill by main spec using confirmed role if available
      options.push({
        spec: signup.mainSpec,
        role: resolveEffectiveSpecRole({
          confirmedRole: signup.confirmedMainRole,
          className: signup.className,
          specName: signup.mainSpec,
          resolver,
        }),
        bucket: "any",
        isOffspec: false,
      });
    } else {
      const mainRole = resolveEffectiveSpecRole({
        confirmedRole: signup.confirmedMainRole,
        className: signup.className,
        specName: signup.mainSpec,
        resolver,
      });
      if (mainRole) {
        options.push({
          spec: signup.mainSpec,
          role: mainRole,
          bucket: mainRole,
          isOffspec: false,
        });
      }
      if (
        signup.allowOffspec &&
        signup.offSpec &&
        signup.offSpec.trim().length > 0
      ) {
        const offRole = resolveEffectiveSpecRole({
          confirmedRole: signup.confirmedOffRole,
          className: signup.className,
          specName: signup.offSpec,
          resolver,
        });
        // Allow off-spec when it offers a distinct role (supports Feral Tank main + Feral DPS off as well!)
        if (offRole && offRole !== mainRole) {
          options.push({
            spec: signup.offSpec.trim(),
            role: offRole,
            bucket: offRole,
            isOffspec: true,
          });
        }
      }

      if (options.length === 0) {
        bench.push(makeBenchEntry(signup, "unverified_spec_role"));
        continue;
      }
    }

    seenEligibleUsers.add(signup.userId);
    eligible.push({
      signup,
      classKey,
      signedAtMs: Date.parse(signup.signedAt),
      options,
    });
  }

  // 4. Build residual flow graph:
  //    ClassCapNode(c) --cap=1--> PlayerNode(i) --cap=1, cost=(0 main / 1 off)--> BucketNode(role|'any') --cap=rem--> Sink
  //    We augment one player at a time in deterministic staged priority order:
  //      Stage 1: Satisfy explicit class minimums (main spec first, then off spec)
  //      Stage 2: Fill remaining open slots using MAIN SPEC only (strictly in signedAt, ID order)
  //      Stage 3: Fill remaining open slots allowing accepted OFF SPEC (fewest off-spec shifts via shortest path)
  const remainingCapacity = openSlotIndices.length;

  const bucketCaps: Record<RaidRole | "any", number> =
    roleQuotas === null
      ? { tank: 0, healer: 0, dps: 0, any: remainingCapacity }
      : {
          tank: Math.max(0, roleQuotas.tank - lockedRoleCounts.tank),
          healer: Math.max(0, roleQuotas.healer - lockedRoleCounts.healer),
          dps: Math.max(0, roleQuotas.dps - lockedRoleCounts.dps),
          any: 0,
        };

  const uniqueClasses = Array.from(
    new Set([
      ...Object.keys(classConstraints),
      ...eligible.map((c) => c.classKey),
    ]),
  ).sort((a, b) => a.localeCompare(b));

  const classNodeIndex = new Map<string, number>();
  let nextNodeId = 0;

  const SINK = nextNodeId++;
  const bucketNodeIndex: Record<RaidRole | "any", number> = {
    tank: nextNodeId++,
    healer: nextNodeId++,
    dps: nextNodeId++,
    any: nextNodeId++,
  };
  for (const cls of uniqueClasses) {
    classNodeIndex.set(cls, nextNodeId++);
  }
  const playerNodeStart = nextNodeId;
  nextNodeId += eligible.length;

  const graph: FlowEdge[][] = Array.from({ length: nextNodeId }, () => []);

  function addEdge(
    from: number,
    to: number,
    cap: number,
    cost: number,
    meta?: { candidateIdx: number; option: CandidateOption },
  ): FlowEdge {
    const forward: FlowEdge = {
      to,
      rev: graph[to]!.length,
      cap,
      cost,
      candidateIdx: meta?.candidateIdx,
      option: meta?.option,
    };
    const backward: FlowEdge = {
      to: from,
      rev: graph[from]!.length,
      cap: 0,
      cost: -cost,
    };
    graph[from]!.push(forward);
    graph[to]!.push(backward);
    return forward;
  }

  // Bucket -> Sink edges
  for (const bucket of ["tank", "healer", "dps", "any"] as const) {
    const cap = bucketCaps[bucket];
    if (cap > 0) {
      addEdge(bucketNodeIndex[bucket], SINK, cap, 0);
    }
  }

  // Track class caps remaining (enforced as a dynamic budget on classNode -> playerNode edges,
  // or via an entry node per class!). Let's give each class a ClassEntry -> ClassNode edge with exact remClassMax!
  const classEntryNode = new Map<string, number>();
  for (const cls of uniqueClasses) {
    const entry = nextNodeId++;
    graph.push([]);
    classEntryNode.set(cls, entry);
    const maxAllowed = classConstraints[cls]?.max;
    const lockedCount = lockedClassCounts[cls] ?? 0;
    const remMax =
      maxAllowed !== undefined
        ? Math.max(0, maxAllowed - lockedCount)
        : remainingCapacity;
    if (remMax > 0) {
      addEdge(entry, classNodeIndex.get(cls)!, remMax, 0);
    }
  }

  // Player edges
  const playerOptionEdges: { candidateIdx: number; edge: FlowEdge }[] = [];
  const playerFromClassEdge: FlowEdge[] = [];

  for (let i = 0; i < eligible.length; i++) {
    const cand = eligible[i]!;
    const pNode = playerNodeStart + i;
    const cNode = classNodeIndex.get(cand.classKey)!;
    // Allow player to be entered via their class cap node
    const clsEdge = addEdge(cNode, pNode, 1, 0);
    playerFromClassEdge.push(clsEdge);

    for (const option of cand.options) {
      if (bucketCaps[option.bucket] <= 0) continue;
      const edge = addEdge(
        pNode,
        bucketNodeIndex[option.bucket],
        1,
        option.isOffspec ? 1 : 0,
        { candidateIdx: i, option },
      );
      playerOptionEdges.push({ candidateIdx: i, edge });
    }
  }

  const matchedPlayer = new Array<boolean>(eligible.length).fill(false);
  let totalMatched = 0;

  // Try to augment flow starting from a single unmatched candidate's class entry -> player -> ... -> SINK
  // Uses Bellman-Ford / SPFA with exact cost = number of off-spec shifts (0 or 1 per edge).
  function tryAugmentCandidate(
    candidateIdx: number,
    allowOffspecEdges: boolean,
  ): boolean {
    if (matchedPlayer[candidateIdx] || totalMatched >= remainingCapacity) {
      return false;
    }

    const cand = eligible[candidateIdx]!;
    const entryNode = classEntryNode.get(cand.classKey)!;
    const pNode = playerNodeStart + candidateIdx;
    const clsToPlayer = playerFromClassEdge[candidateIdx]!;
    if (clsToPlayer.cap <= 0) {
      return false;
    }

    // Check if class entry still has remaining class max capacity
    const entryEdge = graph[entryNode]![0];
    if (!entryEdge || entryEdge.cap <= 0) {
      return false;
    }

    // Find shortest augmenting path from pNode to SINK (respecting allowOffspecEdges)
    const INF = 1e9;
    const dist = new Array<number>(nextNodeId).fill(INF);
    const parentNode = new Array<number>(nextNodeId).fill(-1);
    const parentEdgeIdx = new Array<number>(nextNodeId).fill(-1);
    const inQueue = new Array<boolean>(nextNodeId).fill(false);

    dist[pNode] = 0;
    const queue: number[] = [pNode];
    inQueue[pNode] = true;

    while (queue.length > 0) {
      const u = queue.shift()!;
      inQueue[u] = false;
      const edges = graph[u]!;
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei]!;
        if (e.cap <= 0) continue;
        // Never route backwards into a class node to steal another class's capacity or unmatch a player
        if (u >= playerNodeStart && u < playerNodeStart + eligible.length && e.to < playerNodeStart && e.to > bucketNodeIndex.any) {
          continue;
        }
        if (!allowOffspecEdges && e.cost > 0) continue;

        const nextDist = dist[u]! + e.cost;
        if (nextDist < dist[e.to]!) {
          dist[e.to] = nextDist;
          parentNode[e.to] = u;
          parentEdgeIdx[e.to] = ei;
          if (!inQueue[e.to]) {
            queue.push(e.to);
            inQueue[e.to] = true;
          }
        }
      }
    }

    if (dist[SINK] === INF) {
      return false;
    }

    // Commit flow along entry -> class -> pNode -> ... -> SINK
    entryEdge.cap -= 1;
    graph[entryEdge.to]![entryEdge.rev]!.cap += 1;

    clsToPlayer.cap -= 1;
    graph[clsToPlayer.to]![clsToPlayer.rev]!.cap += 1;

    let cur = SINK;
    while (cur !== pNode) {
      const prev = parentNode[cur]!;
      const ei = parentEdgeIdx[cur]!;
      const e = graph[prev]![ei]!;
      e.cap -= 1;
      graph[e.to]![e.rev]!.cap += 1;
      cur = prev;
    }

    matchedPlayer[candidateIdx] = true;
    totalMatched += 1;
    return true;
  }

  // Stage 1: Satisfy explicit class minimums (main spec first, then off spec)
  const classesWithMin = Object.entries(classConstraints)
    .filter(([, cfg]) => typeof cfg.min === "number" && cfg.min > 0)
    .sort(([a], [b]) => a.localeCompare(b));

  for (const [clsKey, cfg] of classesWithMin) {
    const needed = Math.max(0, (cfg.min ?? 0) - (lockedClassCounts[clsKey] ?? 0));
    let added = 0;
    for (const allowOff of [false, true]) {
      for (let i = 0; i < eligible.length && added < needed; i++) {
        if (eligible[i]!.classKey !== clsKey) continue;
        if (tryAugmentCandidate(i, allowOff)) {
          added += 1;
        }
      }
    }
  }

  // Stage 2: Fill remaining slots with main spec only (in strict signedAt, signupId order)
  for (let i = 0; i < eligible.length; i++) {
    tryAugmentCandidate(i, false);
  }

  // Stage 3: Fill remaining slots allowing accepted off spec (minimizing off-spec shifts)
  for (let i = 0; i < eligible.length; i++) {
    tryAugmentCandidate(i, true);
  }

  // 5. Extract matched assignments from residual graph
  const assignments: {
    candidate: EligibleCandidate;
    option: CandidateOption;
  }[] = [];

  for (const { candidateIdx, edge } of playerOptionEdges) {
    if (edge.cap === 0 && edge.option) {
      assignments.push({
        candidate: eligible[candidateIdx]!,
        option: edge.option,
      });
    }
  }

  // Order newly assigned players deterministically into open slots:
  // role order (tank -> healer -> dps -> null), then signedAt, then signupId
  const roleOrder = (r: RaidRole | null): number =>
    r === "tank" ? 0 : r === "healer" ? 1 : r === "dps" ? 2 : 3;

  assignments.sort((a, b) => {
    const rDiff = roleOrder(a.option.role) - roleOrder(b.option.role);
    if (rDiff !== 0) return rDiff;
    return compareSignupsDeterministically(a.candidate.signup, b.candidate.signup);
  });

  for (let idx = 0; idx < assignments.length && idx < openSlotIndices.length; idx++) {
    const slotIdx = openSlotIndices[idx]!;
    const { candidate, option } = assignments[idx]!;
    const s = candidate.signup;

    slots[slotIdx] = {
      slotIndex: slotIdx,
      groupIndex: Math.floor(slotIdx / 5),
      characterId: s.characterId,
      userId: s.userId,
      characterName: s.characterName,
      className: s.className,
      mainSpec: s.mainSpec,
      offSpec: s.offSpec,
      assignedSpec: option.spec,
      assignedRole: option.role,
      usedOffspec: option.isOffspec,
      locked: false,
    };
  }

  // 6. Compute final counts for bench reasons & unmet requirements
  const finalRoleCounts: Record<RaidRole, number> = {
    tank: 0,
    healer: 0,
    dps: 0,
  };
  const finalClassCounts: Record<string, number> = {};
  let finalFilled = 0;

  for (const slot of slots) {
    if (slot.characterId !== null) {
      finalFilled += 1;
      if (slot.assignedRole) {
        finalRoleCounts[slot.assignedRole] += 1;
      }
      if (slot.className) {
        const cKey = slot.className.trim().toLowerCase();
        finalClassCounts[cKey] = (finalClassCounts[cKey] ?? 0) + 1;
      }
    }
  }

  for (let i = 0; i < eligible.length; i++) {
    if (matchedPlayer[i]) continue;
    const cand = eligible[i]!;
    const classMax = classConstraints[cand.classKey]?.max;
    const currentClassCount = finalClassCounts[cand.classKey] ?? 0;

    let reason: BenchReason;
    if (classMax !== undefined && currentClassCount >= classMax) {
      reason = "class_max_reached";
    } else if (finalFilled >= raidSize) {
      reason = "raid_full";
    } else {
      reason = "role_quota_full";
    }

    bench.push(makeBenchEntry(cand.signup, reason));
  }

  const unmetRequirements: UnmetRequirement[] = [];
  if (roleQuotas) {
    for (const role of ["tank", "healer", "dps"] as const) {
      const required = roleQuotas[role];
      const assigned = finalRoleCounts[role];
      if (assigned < required) {
        unmetRequirements.push({
          type: "role_shortage",
          role,
          required,
          assigned,
          missing: required - assigned,
        });
      }
    }
  }

  for (const [clsKey, cfg] of classesWithMin) {
    const required = cfg.min ?? 0;
    const assigned = finalClassCounts[clsKey] ?? 0;
    if (assigned < required) {
      unmetRequirements.push({
        type: "class_min_shortage",
        className: clsKey,
        required,
        assigned,
        missing: required - assigned,
      });
    }
  }

  return {
    slots,
    bench,
    unmetRequirements,
  };
}

export interface RosterValidationResult {
  hardErrors: string[];
  warnings: string[];
}

export function validateRosterConstraints(
  raidSize: RaidSize,
  constraints: RaidConstraints,
  slots: readonly DraftRosterSlot[],
): RosterValidationResult {
  const hardErrors: string[] = [];
  const warnings: string[] = [];

  if (slots.length !== raidSize) {
    hardErrors.push(`Roster must contain exactly ${raidSize} slots.`);
  }

  const seenUsers = new Set<string>();
  const seenChars = new Set<string>();
  const roleCounts: Record<RaidRole, number> = { tank: 0, healer: 0, dps: 0 };
  const classCounts: Record<string, number> = {};
  let filled = 0;

  for (const slot of slots) {
    if (slot.slotIndex < 0 || slot.slotIndex >= raidSize) {
      hardErrors.push(`Slot index ${slot.slotIndex} is out of bounds.`);
    }
    if (!slot.characterId) continue;
    filled += 1;

    if (seenChars.has(slot.characterId)) {
      hardErrors.push("Duplicate character detected in roster.");
    }
    seenChars.add(slot.characterId);

    if (slot.userId) {
      if (seenUsers.has(slot.userId)) {
        hardErrors.push("One Discord user is assigned to multiple slots.");
      }
      seenUsers.add(slot.userId);
    }

    if (slot.assignedRole) {
      roleCounts[slot.assignedRole] += 1;
    }
    if (slot.className) {
      const cKey = slot.className.trim().toLowerCase();
      classCounts[cKey] = (classCounts[cKey] ?? 0) + 1;
    }
  }

  if (filled < raidSize) {
    warnings.push(`${raidSize - filled} raid slot(s) are still empty.`);
  }

  if (constraints.roleQuotas) {
    const labels: Record<RaidRole, string> = {
      tank: "Tank",
      healer: "Healer",
      dps: "DPS",
    };
    for (const role of ["tank", "healer", "dps"] as const) {
      const req = constraints.roleQuotas[role];
      const cur = roleCounts[role];
      if (cur !== req) {
        warnings.push(`${labels[role]} quota: ${cur}/${req} assigned.`);
      }
    }
  }

  const classConstraints = normalizeClassConstraints(
    constraints.classConstraints,
  );
  for (const [clsKey, cfg] of Object.entries(classConstraints)) {
    const cur = classCounts[clsKey] ?? 0;
    const label = clsKey.charAt(0).toUpperCase() + clsKey.slice(1);
    if (cfg.min !== undefined && cur < cfg.min) {
      warnings.push(`${label} minimum not met: ${cur}/${cfg.min}.`);
    }
    if (cfg.max !== undefined && cur > cfg.max) {
      warnings.push(`${label} maximum exceeded: ${cur}/${cfg.max}.`);
    }
  }

  return { hardErrors, warnings };
}
