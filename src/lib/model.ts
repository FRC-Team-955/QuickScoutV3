import { compareMatches } from "./tba";
import type { NexusStatus } from "./nexus";
export type Mode = "objective" | "subjective" | "pit";

export function formatPersonName(value?: string | null): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  if (!trimmed.includes("@")) return trimmed;
  const local = trimmed.split("@")[0];
  const parts = local.split(".").filter(Boolean);
  if (!parts.length) return trimmed;
  return parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}
export type Match = {
  id: string;
  number: number;
  teams: number[];
  redTeams?: number[];
  blueTeams?: number[];
  label?: string;
  level?: string;
  setNumber?: number;
  time?: number | null;
  actualTime?: number | null;
  redScore?: number;
  blueScore?: number;
  redBreakdown?: Record<string, unknown>;
  blueBreakdown?: Record<string, unknown>;
  manual?: boolean;
};
export type TeamRankInfo = {
  rank: number;
  wins: number;
  losses: number;
  ties: number;
  rp?: number;
};
export type EventData = {
  key: string;
  name: string;
  updatedAt: number;
  matches: Match[];
  teams: { number: number; name: string }[];
  webcasts: { type: string; channel: string; file?: string }[];
  officialOprs: Record<string, number>;
  officialDprs?: Record<string, number>;
  officialCcwms?: Record<string, number>;
  rankings?: Record<string, TeamRankInfo>;
  warnings: string[];
};
export type Draft = {
  id: string;
  mode: Mode;
  matchId: string | null;
  team: number;
  values: Record<string, string | number>;
  eventKey?: string;
  ownerUid: string;
  returnTo?: string;
};
export type Report = Draft & { scoutId: string; scoutName: string; submittedAt: number; editedAt?: number; editedBy?: string };
export type QueueMode = Exclude<Mode, "pit">;
export type QueueEntry = [
  uid: string,
  name: string,
  match: string,
  team: number,
  mode?: QueueMode,
  allowSubjective?: boolean,
];
export type QueueParticipant = {
  uid: string;
  name: string;
  allowSubjective?: boolean;
};
export type OfflineAssignment = { name: string; station: number; mode: QueueMode; backup?: boolean };
export type OfflinePlan = {
  id: string;
  updatedAt: number;
  assignments: Record<string, OfflineAssignment>;
  day?: string;
};
export type ActiveMatch = {
  id: string;
  matchId: string;
  startedAt: number;
  startedBy: string;
  startedByName: string;
  assignments: Record<string, { team: number; name: string; mode?: QueueMode }>;
};
export type PublishedSchedule = {
  eventKey: string;
  eventName: string;
  matches: Match[];
  teams: { number: number; name: string }[];
  preferredMatchId?: string;
  updatedAt: number;
  offlinePlan?: OfflinePlan;
  absent?: Record<string, number[]>;
  eventDetails?: Pick<EventData, "webcasts" | "officialOprs" | "officialDprs" | "officialCcwms" | "rankings" | "warnings">;
};
export type CollectionMode = {
  offline: boolean;
  updatedAt: number;
  updatedBy?: string;
  revision?: number;
};
export type Session = {
  schemaVersion: 1;
  scoutId: string;
  name: string;
  offline: boolean;
  offlineUpdatedAt?: number;
  collectionModeRevision?: number;
  tbaApiKey?: string;
  nexusApiKey?: string;
  integrationKeyChanges?: Partial<{ tbaApiKey: string; nexusApiKey: string }>;
  lastSync: number | null;
  roleCache?: Record<string, { lead: boolean; checkedAt: number }>;
  offlinePlans?: Record<string, OfflinePlan>;
  schedule: Match[];
  queue: QueueEntry[];
  activeMatch?: ActiveMatch | null;
  lastStartedMatchId?: string;
  preferredMode?: QueueMode;
  allowSubjective?: boolean;
  draft: Draft | null;
  reports: Report[];
  outbox: string[];
  eventKey: string;
  homeTeam: number;
  events: Record<string, EventData>;
  absent: Record<string, number[]>;
  language: string;
  nexus: Record<string, NexusStatus>;
  nexusKeys: Record<string, string>;
  preferredMatchId?: string;
  teamFlags?: Record<number, "star" | "out">;
  picklistByEvent?: Record<string, EventPicklist>;
  analyticsWorkspace?: AnalyticsWorkspace;
};

export type EventPicklist = {
  starred: number[];
  out: number[];
  picked: number[];
};

export type AnalyticsWorkspace = {
  currentEventKey?: string;
  view: "teams" | "matchup" | "charts" | "reports";
  reportMode: "all" | Mode;
  chart: "fuel" | "consistency" | "bubble";
  chartSearch?: string;
  reportSearch?: string;
  search: string;
  scout: string;
  eventKey: string;
  reportSort: string;
  sortBy: string;
  sortAsc: boolean;
  customRating: boolean;
  preset: string;
  weights: {
    autoFuel: number;
    teleopFuel: number;
    climb: number;
    opr: number;
    defense: number;
    consistency: number;
    reliability: number;
    pitBonus: number;
  };
  extraColumns: string[];
  showRuledOut: boolean;
  hidePicked: boolean;
  onlyStarred: boolean;
  minMatches: number;
  maxDeadRate: number | "";
  minClimb: number;
  minConsistency: number;
  pitFilters: {
    trench: boolean;
    bump: boolean;
    sotm: boolean;
    pass: boolean;
    hasPit: boolean;
    hasSubj: boolean;
  };
  fieldRules: {
    fieldKey: string;
    op: "contains" | "gte" | "lte" | "yes";
    value: string;
  }[];
  matchupId: string;
};

export const initialSession = (): Session => ({
  schemaVersion: 1,
  scoutId: crypto.randomUUID(),
  name: "",
  offline: false,
  lastSync: null,
  schedule: [
    { id: "demo-qm1", number: 1, teams: [955, 749, 997, 2471, 1540, 2046] },
    { id: "demo-qm2", number: 2, teams: [1540, 955, 2046, 997, 2471, 749] },
    { id: "demo-qm3", number: 3, teams: [997, 2046, 749, 955, 1540, 2471] },
  ],
  queue: [],
  activeMatch: null,
  preferredMode: "objective",
  allowSubjective: false,
  draft: null,
  reports: [],
  outbox: [],
  eventKey: "demo",
  homeTeam: 955,
  events: {},
  absent: {},
  language: "en",
  nexus: {},
  nexusKeys: {},
});

export function assignQueueSlots(
  participants: QueueParticipant[],
  schedule: Match[],
  preferredMatchId?: string,
  activeMatchId?: string | null,
): QueueEntry[] {
  if (!participants.length || !schedule.length) return [];
  const prefIndex = preferredMatchId
    ? schedule.findIndex((match) => match.id === preferredMatchId)
    : -1;
  const unplayedIndex = schedule.findIndex(
    (match) => (match.redScore ?? -1) < 0 || (match.blueScore ?? -1) < 0,
  );
  const startIndex = prefIndex >= 0 ? prefIndex : unplayedIndex >= 0 ? unplayedIndex : 0;
  const upcoming = schedule
    .slice(startIndex)
    .filter((match) => match.id !== activeMatchId && match.teams.some((team) => Number.isInteger(team) && team > 0));
  if (!upcoming.length) return [];

  const entries: QueueEntry[] = [];
  let remaining = [...participants];

  for (const match of upcoming) {
    if (!remaining.length) break;
    const validTeams = match.teams.filter((team) => Number.isInteger(team) && team > 0);
    if (!validTeams.length) continue;

    // First fill up to 6 Objective slots strictly from the head of the queue.
    const objCount = Math.min(validTeams.length, remaining.length);
    for (let i = 0; i < objCount; i++) {
      const p = remaining[i];
      entries.push([p.uid, p.name, match.id, validTeams[i], "objective", !!p.allowSubjective]);
    }
    remaining = remaining.slice(objCount);

    // Only after all Objective slots of this match are taken (slot 7+ onward) pull willing scouts for Subjective.
    if (objCount === validTeams.length && remaining.length > 0) {
      const subjIndices: number[] = [];
      for (let i = 0; i < remaining.length && subjIndices.length < validTeams.length; i++) {
        if (remaining[i].allowSubjective) subjIndices.push(i);
      }
      if (subjIndices.length) {
        const picked = new Set(subjIndices);
        subjIndices.forEach((idx, slot) => {
          const p = remaining[idx];
          entries.push([p.uid, p.name, match.id, validTeams[slot], "subjective", true]);
        });
        remaining = remaining.filter((_, idx) => !picked.has(idx));
      }
    }
  }

  return entries;
}

export function applyPublishedSchedule(session: Session, published: PublishedSchedule): Session {
  const savedPlan = session.offlinePlans?.[published.eventKey];
  const incomingPlan = published.offlinePlan;
  const useIncomingPlan = incomingPlan && (!savedPlan
    || (incomingPlan.day && (!savedPlan.day || incomingPlan.day > savedPlan.day))
    || (incomingPlan.day === savedPlan.day && incomingPlan.updatedAt >= savedPlan.updatedAt));
  const existingEvent = session.events[published.eventKey];
  const existingById = new Map((existingEvent?.matches ?? []).map((match) => [match.id, match]));
  const mergedMatches = [...published.matches].sort(compareMatches).map((match) => {
    const local = existingById.get(match.id);
    if (!local) return match;
    return {
      ...match,
      redBreakdown: match.redBreakdown ?? local.redBreakdown,
      blueBreakdown: match.blueBreakdown ?? local.blueBreakdown,
    };
  });
  const nextEvent: EventData = {
    key: published.eventKey,
    name: published.eventName || existingEvent?.name || published.eventKey,
    updatedAt: published.updatedAt || existingEvent?.updatedAt || Date.now(),
    matches: mergedMatches,
    teams: published.teams.length ? published.teams : (existingEvent?.teams ?? []),
    webcasts: published.eventDetails?.webcasts ?? existingEvent?.webcasts ?? [],
    officialOprs: published.eventDetails?.officialOprs ?? existingEvent?.officialOprs ?? {},
    officialDprs: published.eventDetails?.officialDprs ?? existingEvent?.officialDprs ?? {},
    officialCcwms: published.eventDetails?.officialCcwms ?? existingEvent?.officialCcwms ?? {},
    rankings: published.eventDetails?.rankings ?? existingEvent?.rankings ?? {},
    warnings: published.eventDetails?.warnings ?? existingEvent?.warnings ?? [],
  };
  return {
    ...session,
    offlinePlans: useIncomingPlan
      ? { ...session.offlinePlans, [published.eventKey]: incomingPlan }
      : session.offlinePlans,
    eventKey: published.eventKey,
    schedule: mergedMatches,
    absent: published.absent !== undefined ? published.absent : session.absent,
    preferredMatchId: mergedMatches.some((match) => match.id === published.preferredMatchId)
      ? published.preferredMatchId
      : undefined,
    events: {
      ...session.events,
      [published.eventKey]: nextEvent,
    },
  };
}

export function matchMatchesQueue(match: Match, queueMatch: string): boolean {
  const needle = queueMatch.trim().toLowerCase();
  if (!needle) return false;
  if (match.id.toLowerCase() === needle) return true;
  if (match.label && match.label.toLowerCase() === needle) return true;
  if (
    (match.level ?? "qm") === "qm" &&
    (needle === String(match.number) || needle === `qual ${match.number}` || needle === `qm${match.number}`)
  )
    return true;
  return match.id.toLowerCase().endsWith(`_${needle}`);
}

export type OfflineMatchReason = "sequence" | "time" | "preferred" | "next" | "fallback";

export function pickOfflineMatch(
  session: Session,
  mode: Mode,
  uid?: string,
  nowMs = Date.now(),
): { match: Match | null; reason: OfflineMatchReason } {
  const schedule = session.schedule;
  if (!schedule.length) return { match: null, reason: "fallback" };

  const eventReportsForMode = session.reports.filter(
    (report) => report.mode === mode && (report.eventKey ?? "demo") === session.eventKey && !!report.matchId,
  );
  const myMatchIds = new Set<string>();
  const observedByMatch = new Map<string, Set<number>>();
  let latestMyReport: Report | null = null;

  for (const report of eventReportsForMode) {
    const matchId = report.matchId!;
    const set = observedByMatch.get(matchId) ?? new Set<number>();
    set.add(report.team);
    observedByMatch.set(matchId, set);

    if (report.scoutId === session.scoutId || (uid && report.ownerUid === uid)) {
      myMatchIds.add(matchId);
      if (!latestMyReport || report.submittedAt > latestMyReport.submittedAt) {
        latestMyReport = report;
      }
    }
  }

  const isPlayed = (match: Match) => (match.redScore ?? -1) >= 0 && (match.blueScore ?? -1) >= 0;
  const isEligible = (match: Match) => {
    if (isPlayed(match) || myMatchIds.has(match.id)) return false;
    const observed = observedByMatch.get(match.id);
    if (observed && match.teams.length > 0 && match.teams.every((team) => observed.has(team))) {
      return false;
    }
    return true;
  };

  const eligible = schedule.filter(isEligible);
  const nowSec = nowMs / 1000;

  // 1. If the scout submitted a match report recently (<= 25 min), advance to the next match in order
  //    so behind-schedule events stay aligned without skipping unplayed matches.
  if (latestMyReport && nowMs - latestMyReport.submittedAt <= 25 * 60 * 1000) {
    const latestIdx = schedule.findIndex((match) => match.id === latestMyReport!.matchId);
    if (latestIdx >= 0) {
      const nextSeq = schedule.slice(latestIdx + 1).find(isEligible);
      if (
        nextSeq &&
        (!nextSeq.time || Math.abs(nextSeq.time - nowSec) <= 4 * 60 * 60)
      ) {
        return { match: nextSeq, reason: "sequence" };
      }
    }
  }

  // 2. Otherwise pick the match at a reasonable current time (-60 min to +90 min around now).
  const timed = eligible.filter(
    (match) =>
      typeof match.time === "number" &&
      Number.isFinite(match.time) &&
      match.time >= nowSec - 60 * 60 &&
      match.time <= nowSec + 90 * 60,
  );
  if (timed.length) {
    let best = timed[0];
    let bestPenalty = Infinity;
    for (const candidate of timed) {
      const delta = candidate.time! - nowSec;
      const penalty = delta >= -3 * 60 ? Math.abs(delta) : Math.abs(delta) + 12 * 60;
      if (penalty < bestPenalty) {
        best = candidate;
        bestPenalty = penalty;
      }
    }
    return { match: best, reason: "time" };
  }

  // 3. Fall back to preferredMatchId or sequential unplayed match when timestamps are absent/stale.
  if (session.preferredMatchId) {
    const preferred = eligible.find((match) => match.id === session.preferredMatchId);
    if (preferred) return { match: preferred, reason: "preferred" };
  }
  if (eligible.length) return { match: eligible[0], reason: "next" };

  const unplayed = schedule.find((match) => !isPlayed(match));
  return { match: unplayed ?? schedule[0], reason: "fallback" };
}

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function stationLabel(station: number): string {
  return `${station < 3 ? "Red" : "Blue"} ${station % 3 + 1}`;
}

export function parseOfflinePlan(value: unknown): OfflinePlan | undefined {
  if (!value || typeof value !== "object") return;
  const plan = value as OfflinePlan;
  if (typeof plan.id !== "string" || !Number.isFinite(plan.updatedAt)
    || (plan.day !== undefined && typeof plan.day !== "string")
    || !plan.assignments || typeof plan.assignments !== "object" || Array.isArray(plan.assignments)) return;
  const slots = new Set<string>();
  for (const [uid, assignment] of Object.entries(plan.assignments)) {
    if (!uid || !assignment || typeof assignment.name !== "string"
      || !Number.isInteger(assignment.station) || assignment.station < 0 || assignment.station > 5
      || !["objective", "subjective"].includes(assignment.mode)) return;
    const slot = `${assignment.mode}:${assignment.station}`;
    if (assignment.backup !== undefined && typeof assignment.backup !== "boolean") return;
    if (!assignment.backup) {
      if (slots.has(slot)) return;
      slots.add(slot);
    }
  }
  return plan;
}

export function offlinePlanForDay(previous: OfflinePlan | undefined, day: string, now = Date.now()): OfflinePlan {
  return previous?.day === day ? previous : {
    id: crypto.randomUUID(), day, updatedAt: now, assignments: {},
  };
}

export function reserveOfflineStation(
  plan: OfflinePlan, uid: string, name: string, allowSubjective = false,
): OfflinePlan {
  if (plan.assignments[uid]) return plan;
  const assignments = Object.values(plan.assignments);
  const objectiveStations = new Set(assignments.filter((entry) => entry.mode === "objective").map((entry) => entry.station));
  const mode: QueueMode = allowSubjective && objectiveStations.size === 6 ? "subjective" : "objective";
  const counts = [0, 1, 2, 3, 4, 5].map((station) =>
    assignments.filter((entry) => entry.mode === mode && entry.station === station).length,
  );
  const station = counts.indexOf(Math.min(...counts));
  return {
    ...plan,
    updatedAt: Math.max(Date.now(), plan.updatedAt + 1),
    assignments: {
      ...plan.assignments,
      [uid]: { name, mode, station, backup: counts[station] > 0 },
    },
  };
}

// Local suggestion balancing match coverage, event-wide team coverage, and scout spread.
export function suggestTeam(session: Session, match: Match, mode: Mode, uid?: string, offline = session.offline): number | null {
  if (match.teams.length !== 6 || match.teams.some((team) => !Number.isInteger(team) || team < 1))
    return null;
  if (offline && mode !== "pit") {
    const plan = session.offlinePlans?.[session.eventKey];
    const assignment = plan?.assignments[uid || session.scoutId];
    if (plan && (!assignment || assignment.mode !== mode)) return null;
    // Without a published plan this remains stable, but cannot guarantee coverage.
    const station = assignment?.station ?? fnv1a(`${session.eventKey}:${mode}:${uid || session.scoutId}`) % 6;
    const teams = match.redTeams?.length === 3 && match.blueTeams?.length === 3
      ? [...match.redTeams, ...match.blueTeams] : match.teams;
    return teams[station] ?? null;
  }
  const eventReports = session.reports.filter(
    (report) => report.mode === mode && (report.eventKey ?? "demo") === session.eventKey,
  );
  const observed = new Set(
    eventReports.filter((report) => report.matchId === match.id).map((report) => report.team),
  );
  if (uid && !session.offline) {
    const mine = session.queue.find(
      ([entryUid, , entryMatch, entryTeam]) =>
        entryUid === uid &&
        matchMatchesQueue(match, entryMatch) &&
        match.teams.includes(entryTeam) &&
        !observed.has(entryTeam),
    );
    if (mine) return mine[3];
  }
  const queuedByOthers = session.offline
    ? new Set<number>()
    : new Set(
        session.queue
          .filter(([entryUid, , entryMatch]) => entryUid !== uid && matchMatchesQueue(match, entryMatch))
          .map(([, , , entryTeam]) => entryTeam),
      );
  const teamCounts = new Map<number, number>();
  for (const report of eventReports) {
    teamCounts.set(report.team, (teamCounts.get(report.team) ?? 0) + 1);
  }
  const scoutKey = uid || session.scoutId;
  const ranked = match.teams
    .filter((team) => !observed.has(team))
    .sort((a, b) => {
      const aQueued = queuedByOthers.has(a) ? 1 : 0;
      const bQueued = queuedByOthers.has(b) ? 1 : 0;
      if (aQueued !== bQueued) return aQueued - bQueued;
      const aCount = teamCounts.get(a) ?? 0;
      const bCount = teamCounts.get(b) ?? 0;
      if (aCount !== bCount) return aCount - bCount;
      return fnv1a(`${scoutKey}:${match.id}:${a}`) - fnv1a(`${scoutKey}:${match.id}:${b}`);
    });
  return ranked[0] ?? null;
}

export function submitDraft(session: Session, now = Date.now(), editor?: string): Session {
  if (!session.draft || !session.name.trim()) throw new Error("A scout name and draft are required.");
  const { returnTo: _returnTo, ...draftFields } = session.draft;
  const existing = session.reports.find((report) => report.id === session.draft!.id);
  const report: Report = existing
    ? {
        ...existing,
        mode: draftFields.mode,
        matchId: draftFields.matchId,
        team: draftFields.team,
        eventKey: draftFields.eventKey ?? existing.eventKey,
        values: draftFields.values,
        editedAt: now,
        editedBy: editor ?? session.name,
      }
    : {
        ...draftFields,
        scoutId: session.scoutId,
        scoutName: formatPersonName(session.name) || session.name.trim(),
        submittedAt: now,
      };
  return {
    ...session,
    draft: null,
    reports: [...session.reports.filter((item) => item.id !== report.id), report],
    outbox: [...new Set([...session.outbox, report.id])],
  };
}

export function applyEvent(session: Session, event: EventData): Session {
  const previous = session.events[session.eventKey] ?? {
    key: session.eventKey,
    name: session.eventKey === "demo" ? "Demo event" : session.eventKey,
    updatedAt: 0,
    matches: [],
    teams: [],
    webcasts: [],
    officialOprs: {},
    warnings: [],
  };
  const manual =
    session.eventKey === event.key
      ? session.schedule.filter(
          (match) => match.manual && !event.matches.some((item) => item.id === match.id),
        )
      : [];
  const next = { ...event, matches: [...event.matches, ...manual].sort(compareMatches) };
  return {
    ...session,
    eventKey: event.key,
    schedule: next.matches,
    preferredMatchId: next.matches.some((match) => match.id === session.preferredMatchId)
      ? session.preferredMatchId
      : undefined,
    events: {
      ...session.events,
      [session.eventKey]: { ...previous, matches: session.schedule },
      [event.key]: next,
    },
  };
}


export function removePitAuto(values: Draft["values"], index: number): Draft["values"] {
  const count = Number(values.autoCount ?? 0);
  const next: Draft["values"] = {};
  for (const [key, value] of Object.entries(values)) {
    const auto = key.match(/^auto_(\d+)_(.+)$/);
    if (!auto) next[key] = value;
    else if (Number(auto[1]) !== index) {
      const number = Number(auto[1]);
      next[`auto_${number > index ? number - 1 : number}_${auto[2]}`] = value;
    }
  }
  return { ...next, autoCount: Math.max(0, count - 1) };
}
