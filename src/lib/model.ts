import type { NexusStatus } from "./nexus";
export type Mode = "objective" | "subjective" | "pit";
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
export type EventData = {
  key: string;
  name: string;
  updatedAt: number;
  matches: Match[];
  teams: { number: number; name: string }[];
  webcasts: { type: string; channel: string; file?: string }[];
  officialOprs: Record<string, number>;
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
export type Report = Draft & { scoutId: string; scoutName: string; submittedAt: number };
export type QueueEntry = [uid: string, name: string, match: string, team: number];
export type ActiveMatch = {
  id: string;
  matchId: string;
  startedAt: number;
  startedBy: string;
  startedByName: string;
  assignments: Record<string, { team: number; name: string }>;
};
export type PublishedSchedule = {
  eventKey: string;
  eventName: string;
  matches: Match[];
  teams: { number: number; name: string }[];
  preferredMatchId?: string;
  updatedAt: number;
};
export type Session = {
  schemaVersion: 1;
  scoutId: string;
  name: string;
  offline: boolean;
  lastSync: number | null;
  roleCache?: Record<string, { lead: boolean; checkedAt: number }>;
  schedule: Match[];
  queue: QueueEntry[];
  activeMatch?: ActiveMatch | null;
  lastStartedMatchId?: string;
  preferredMode?: Exclude<Mode, "pit">;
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
  participants: { uid: string; name: string }[],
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
  const upcoming = schedule.slice(startIndex).filter((match) => match.id !== activeMatchId);
  const slots: { matchId: string; team: number }[] = [];
  for (const match of upcoming) {
    for (const team of match.teams) {
      if (Number.isInteger(team) && team > 0) slots.push({ matchId: match.id, team });
    }
  }
  const entries: QueueEntry[] = [];
  for (let i = 0; i < participants.length && i < slots.length; i++) {
    entries.push([participants[i].uid, participants[i].name, slots[i].matchId, slots[i].team]);
  }
  return entries;
}

export function applyPublishedSchedule(session: Session, published: PublishedSchedule): Session {
  const existingEvent = session.events[published.eventKey];
  const existingById = new Map((existingEvent?.matches ?? []).map((match) => [match.id, match]));
  const mergedMatches = published.matches.map((match) => {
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
    webcasts: existingEvent?.webcasts ?? [],
    officialOprs: existingEvent?.officialOprs ?? {},
    warnings: existingEvent?.warnings ?? [],
  };
  return {
    ...session,
    eventKey: published.eventKey,
    schedule: mergedMatches,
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

// Local suggestion with optional shared queue awareness. Exclusive server claims belong in transactions.
export function suggestTeam(session: Session, match: Match, mode: Mode, uid?: string): number | null {
  if (match.teams.length !== 6 || match.teams.some((team) => !Number.isInteger(team) || team < 1))
    return null;
  const observed = new Set(
    session.reports
      .filter(
        (report) =>
          report.matchId === match.id &&
          report.mode === mode &&
          (report.eventKey ?? "demo") === session.eventKey,
      )
      .map((report) => report.team),
  );
  if (uid) {
    const mine = session.queue.find(
      ([entryUid, , entryMatch, entryTeam]) =>
        entryUid === uid &&
        matchMatchesQueue(match, entryMatch) &&
        match.teams.includes(entryTeam) &&
        !observed.has(entryTeam),
    );
    if (mine) return mine[3];
  }
  const queuedByOthers = new Set(
    session.queue
      .filter(([entryUid, , entryMatch]) => entryUid !== uid && matchMatchesQueue(match, entryMatch))
      .map(([, , , entryTeam]) => entryTeam),
  );
  const offset = Array.from(session.scoutId + match.id).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const ordered = match.teams.map((_, index) => match.teams[(index + offset) % match.teams.length]);
  return (
    ordered.find((team) => !observed.has(team) && !queuedByOthers.has(team)) ??
    ordered.find((team) => !observed.has(team)) ??
    null
  );
}

export function submitDraft(session: Session, now = Date.now()): Session {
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
        submittedAt: now,
      }
    : {
        ...draftFields,
        scoutId: session.scoutId,
        scoutName: session.name.trim(),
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
  const next = { ...event, matches: [...event.matches, ...manual] };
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
