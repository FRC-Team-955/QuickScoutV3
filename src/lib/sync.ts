import { compareMatches } from "./tba";
import { deleteDoc, doc, runTransaction } from "firebase/firestore";
import { db } from "./firebase";
import { sameReport } from "./transfer";
import {
  applyPublishedSchedule,
  assignQueueSlots,
  formatPersonName,
  parseOfflinePlan,
  reserveOfflineStation,
  offlinePlanForDay,
  type ActiveMatch,
  type CollectionMode,
  type Match,
  type PublishedSchedule,
  type QueueEntry,
  type QueueMode,
  type QueueParticipant,
  type Report,
  type Session,
} from "./model";

export function acknowledgeUpload(session: Session, uploaded: Report, now = Date.now()): Session {
  const latest = session.reports.find((report) => report.id === uploaded.id);
  return {
    ...session,
    outbox: latest && sameReport(latest, uploaded)
      ? session.outbox.filter((id) => id !== uploaded.id)
      : session.outbox,
    lastSync: now,
  };
}

export function hasReportUpdates(session: Session, incoming: Report[], removedIds?: Set<string>): boolean {
  const pending = new Set(session.outbox);
  const existing = new Map(session.reports.map((report) => [report.id, report]));
  if (removedIds) {
    for (const id of removedIds) {
      if (!pending.has(id) && existing.has(id)) return true;
    }
  }
  return incoming.some((report) => {
    if (pending.has(report.id)) return false;
    const local = existing.get(report.id);
    return !local || !sameReport(local, report);
  });
}

// Keep local records absent from the response; pending local edits take priority.
export function mergeDownloadedReports(
  session: Session,
  downloaded: Report[],
  removedIds?: Set<string>,
): Session {
  const pending = new Set(session.outbox);
  const reports = new Map(session.reports.map((report) => [report.id, report]));
  if (removedIds) {
    for (const id of removedIds) {
      if (!pending.has(id)) reports.delete(id);
    }
  }
  for (const report of downloaded) {
    if (!pending.has(report.id)) reports.set(report.id, report);
  }
  return { ...session, reports: [...reports.values()] };
}

export async function deleteReportFromServer(reportId: string): Promise<void> {
  await withTimeout(deleteDoc(doc(db, "reports", reportId)));
}

function parseQueueMode(value: unknown): QueueMode {
  return value === "subjective" ? "subjective" : "objective";
}

function parseQueueEntry(item: unknown): QueueEntry | null {
  let value = item;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (Array.isArray(value) && value.length >= 4) {
    const uid = String(value[0] ?? "").trim();
    const name = String(value[1] ?? "").trim();
    const match = String(value[2] ?? "").trim();
    const team = Number(value[3]);
    if (!uid || !match || !Number.isInteger(team) || team < 1) return null;
    const mode = parseQueueMode(value[4]);
    const allowSubjective = typeof value[5] === "boolean" ? value[5] : mode === "subjective";
    return [uid, name || uid, match, team, mode, allowSubjective];
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const uid = String(record.uid ?? record.UID ?? "").trim();
    const name = String(record.name ?? "").trim();
    const match = String(record.match ?? record.matchId ?? "").trim();
    const team = Number(record.team);
    if (!uid || !match || !Number.isInteger(team) || team < 1) return null;
    const mode = parseQueueMode(record.mode);
    const allowSubjective =
      typeof record.allowSubjective === "boolean"
        ? record.allowSubjective
        : mode === "subjective";
    return [uid, name || uid, match, team, mode, allowSubjective];
  }
  return null;
}

function toParticipants(entries: QueueEntry[]): QueueParticipant[] {
  return entries.map(([uid, name, , , mode, allowSubjective]) => ({
    uid,
    name,
    allowSubjective: allowSubjective ?? mode === "subjective",
  }));
}

export function normalizeQueue(raw: unknown): QueueEntry[] {
  const items = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? Object.entries(raw as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, value]) => value)
      : [];
  return items.map(parseQueueEntry).filter((entry): entry is QueueEntry => entry !== null);
}

export function updateQueue(session: Session, downloaded: unknown): Session {
  return { ...session, queue: normalizeQueue(downloaded) };
}

function readQueueField(data: Record<string, unknown> | undefined): unknown {
  return data && "queue" in data ? data.queue : data;
}

function serializeQueue(entries: QueueEntry[]): Record<string, QueueEntry> {
  return Object.fromEntries(
    entries.map((entry, index) => [`${String(index).padStart(4, "0")}_${entry[0]}`, entry]),
  );
}

function compactMatch(match: Match): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: match.id,
    number: match.number,
    teams: match.teams,
  };
  if (match.redTeams) out.redTeams = match.redTeams;
  if (match.blueTeams) out.blueTeams = match.blueTeams;
  if (match.label !== undefined) out.label = match.label;
  if (match.level !== undefined) out.level = match.level;
  if (match.setNumber !== undefined) out.setNumber = match.setNumber;
  if (match.time !== undefined) out.time = match.time;
  if (match.actualTime !== undefined) out.actualTime = match.actualTime;
  if (match.redScore !== undefined) out.redScore = match.redScore;
  if (match.blueScore !== undefined) out.blueScore = match.blueScore;
  if (match.manual !== undefined) out.manual = match.manual;
  return out;
}

export function buildPublishedSchedule(session: Session): PublishedSchedule {
  const event = session.events[session.eventKey];
  const schedule: PublishedSchedule = {
    eventKey: session.eventKey,
    eventName: event?.name ?? (session.eventKey === "demo" ? "Demo event" : session.eventKey),
    matches: [...session.schedule].sort(compareMatches),
    teams: event?.teams ?? [],
    updatedAt: event?.updatedAt || Date.now(),
    absent: session.absent,
  };
  if (event) schedule.eventDetails = {
    webcasts: event.webcasts, officialOprs: event.officialOprs,
    officialDprs: event.officialDprs ?? {}, officialCcwms: event.officialCcwms ?? {},
    rankings: event.rankings ?? {}, warnings: event.warnings,
  };
  if (session.preferredMatchId) schedule.preferredMatchId = session.preferredMatchId;
  const plan = session.offlinePlans?.[session.eventKey];
  if (plan) schedule.offlinePlan = plan;
  return schedule;
}

export function serializeScheduleState(schedule: PublishedSchedule): Record<string, unknown> {
  const out: Record<string, unknown> = {
    eventKey: schedule.eventKey,
    eventName: schedule.eventName,
    matches: schedule.matches.map(compactMatch),
    teams: schedule.teams.map((team) => ({ number: team.number, name: team.name })),
    updatedAt: schedule.updatedAt,
  };
  if (schedule.eventDetails) out.eventDetails = JSON.parse(JSON.stringify(schedule.eventDetails));
  if (schedule.preferredMatchId) out.preferredMatchId = schedule.preferredMatchId;
  if (schedule.offlinePlan) out.offlinePlan = schedule.offlinePlan;
  if (schedule.absent !== undefined) out.absent = schedule.absent;
  return out;
}

function parseAbsentMap(value: unknown): Record<string, number[]> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, number[]> = {};
  for (const [matchId, teams] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(teams)) continue;
    const cleaned = teams.map(Number).filter((team) => Number.isInteger(team) && team > 0);
    if (cleaned.length) out[matchId] = cleaned;
  }
  return out;
}

export function parseQueueDoc(data: Record<string, unknown> | undefined): {
  queue: QueueEntry[];
  participants: QueueParticipant[];
  activeMatch: ActiveMatch | null;
  scheduleState: PublishedSchedule | null;
  collectionMode: CollectionMode | null;
} {
  const queue = normalizeQueue(readQueueField(data));
  const rawActive = data?.activeMatch;
  let activeMatch: ActiveMatch | null = null;
  if (rawActive && typeof rawActive === "object" && !Array.isArray(rawActive)) {
    const a = rawActive as Record<string, unknown>;
    if (
      typeof a.id === "string" &&
      typeof a.matchId === "string" &&
      a.assignments &&
      typeof a.assignments === "object"
    ) {
      activeMatch = {
        id: a.id,
        matchId: a.matchId,
        startedAt: Number(a.startedAt ?? 0),
        startedBy: String(a.startedBy ?? ""),
        startedByName: String(a.startedByName ?? ""),
        assignments: a.assignments as ActiveMatch["assignments"],
      };
    }
  }
  const rawSchedule = data?.scheduleState;
  let scheduleState: PublishedSchedule | null = null;
  if (rawSchedule && typeof rawSchedule === "object" && !Array.isArray(rawSchedule)) {
    const s = rawSchedule as Record<string, unknown>;
    if (typeof s.eventKey === "string" && Array.isArray(s.matches)) {
      scheduleState = {
        eventKey: s.eventKey,
        eventName: typeof s.eventName === "string" ? s.eventName : s.eventKey,
        matches: [...s.matches as Match[]].sort(compareMatches),
        teams: Array.isArray(s.teams) ? (s.teams as PublishedSchedule["teams"]) : [],
        preferredMatchId: typeof s.preferredMatchId === "string" ? s.preferredMatchId : undefined,
        updatedAt: Number(s.updatedAt ?? 0),
        offlinePlan: parseOfflinePlan(s.offlinePlan),
        absent: parseAbsentMap(s.absent),
        ...(s.eventDetails && typeof s.eventDetails === "object" ? { eventDetails: s.eventDetails as PublishedSchedule["eventDetails"] } : {}),
      };
    }
  }
  const rawMode = data?.collectionMode;
  let collectionMode: CollectionMode | null = null;
  if (rawMode && typeof rawMode === "object" && !Array.isArray(rawMode)) {
    const m = rawMode as Record<string, unknown>;
    if (typeof m.offline === "boolean") {
      collectionMode = {
        offline: m.offline,
        updatedAt: Number(m.updatedAt ?? 0),
        updatedBy: typeof m.updatedBy === "string" ? m.updatedBy : undefined,
        ...(typeof m.revision === "number" && Number.isSafeInteger(m.revision) && m.revision > 0 ? { revision: m.revision } : {}),
      };
    }
  }
  const rawParticipants = data?.participants;
  const participants: QueueParticipant[] = Array.isArray(rawParticipants)
    ? rawParticipants
        .map((item): QueueParticipant | null => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return null;
          const p = item as Record<string, unknown>;
          const uid = String(p.uid ?? "").trim();
          const name = String(p.name ?? "").trim();
          if (!uid) return null;
          return { uid, name: name || uid, allowSubjective: !!p.allowSubjective };
        })
        .filter((entry): entry is QueueParticipant => entry !== null)
    : toParticipants(queue);
  return { queue, participants, activeMatch, scheduleState, collectionMode };
}

// Consume an assignment already being filled or submitted, including manual/offline work.
export function applyLiveQueueDoc(current: Session, data: Record<string, unknown> | undefined, uid: string, canOpen = true): Session {
  const parsed = parseQueueDoc(data);
  let next = parsed.scheduleState ? applyPublishedSchedule(current, parsed.scheduleState) : current;
  next = applyCollectionMode({ ...next, queue: parsed.queue, activeMatch: parsed.activeMatch }, parsed.collectionMode);
  const active = parsed.activeMatch;
  const assignment = active?.assignments[uid];
  if (!active || !assignment) return next;
  const matchesAssignment = (report: Session["draft"]) => report &&
    report.ownerUid === uid && (report.eventKey ?? "demo") === next.eventKey &&
    report.matchId === active.matchId && report.team === assignment.team &&
    report.mode === (assignment.mode ?? "objective");
  if (matchesAssignment(next.draft) || next.reports.some(matchesAssignment)) {
    return { ...next, lastStartedMatchId: active.id };
  }
  if (next.offline || !canOpen || next.draft || next.lastStartedMatchId === active.id) return next;
  return {
    ...next, lastStartedMatchId: active.id,
    draft: {
      id: crypto.randomUUID(), mode: assignment.mode ?? "objective", eventKey: next.eventKey,
      matchId: active.matchId, team: assignment.team, ownerUid: uid, values: {},
    },
  };
}

export function applyCollectionMode(session: Session, mode: CollectionMode | null): Session {
  if (!mode) return session;
  const newer = mode.revision !== undefined
    ? mode.revision >= (session.collectionModeRevision ?? 0)
    : !session.collectionModeRevision && mode.updatedAt > (session.offlineUpdatedAt ?? 0);
  return newer ? {
    ...session, offline: mode.offline, offlineUpdatedAt: mode.updatedAt,
    ...(mode.revision !== undefined ? { collectionModeRevision: mode.revision } : {}),
  } : session;
}

export async function publishCollectionMode(offline: boolean, uid: string): Promise<CollectionMode> {
  return withTimeout(runTransaction(db, async transaction => {
    const ref = doc(db, "queue", "test");
    const snapshot = await transaction.get(ref);
    const previous = parseQueueDoc(snapshot.data()).collectionMode;
    const collectionMode: CollectionMode = {
      offline, updatedAt: Date.now(), updatedBy: uid, revision: (previous?.revision ?? 0) + 1,
    };
    transaction.set(ref, { collectionMode }, { mergeFields: ["collectionMode"] });
    return collectionMode;
  }));
}

export async function joinSharedQueue(
  session: Session,
  uid: string,
  allowSubjective = !!session.allowSubjective,
) {
  const scoutName = formatPersonName(session.name) || session.name.trim();
  if (!scoutName) throw new Error("A scout name is required.");

  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      const parsed = parseQueueDoc(snapshot.data());
      const schedule = parsed.scheduleState?.matches.length ? parsed.scheduleState.matches : session.schedule;
      const preferredMatchId = parsed.scheduleState
        ? parsed.scheduleState.preferredMatchId
        : session.preferredMatchId;
      const participants = [...parsed.participants];
      const existingIndex = participants.findIndex((entry) => entry.uid === uid);
      if (existingIndex >= 0) {
        participants[existingIndex] = { uid, name: scoutName, allowSubjective };
      } else {
        participants.push({ uid, name: scoutName, allowSubjective });
      }
      const nextQueue = assignQueueSlots(
        participants,
        schedule,
        preferredMatchId,
        parsed.activeMatch?.matchId,
      );
      if (nextQueue.length < participants.length) {
        throw new Error("No upcoming match slots remain in the schedule.");
      }
      const scheduleState = parsed.scheduleState;
      const offlinePlan = scheduleState?.offlinePlan
        ? reserveOfflineStation(scheduleState.offlinePlan, uid, scoutName, allowSubjective) : undefined;
      const published = scheduleState && offlinePlan ? { ...scheduleState, offlinePlan } : scheduleState;
      transaction.update(ref, {
        participants, queue: serializeQueue(nextQueue),
        ...(offlinePlan ? { "scheduleState.offlinePlan": offlinePlan } : {}),
      });
      return { ...parsed, scheduleState: published, participants, queue: nextQueue };
    }),
  );
}

export async function updateQueueSubjectivePreference(
  session: Session,
  uid: string,
  allowSubjective: boolean,
) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) {
        return { queue: [] as QueueEntry[], participants: [], activeMatch: null, scheduleState: null, collectionMode: null };
      }
      const parsed = parseQueueDoc(snapshot.data());
      const schedule = parsed.scheduleState?.matches.length ? parsed.scheduleState.matches : session.schedule;
      const preferredMatchId = parsed.scheduleState
        ? parsed.scheduleState.preferredMatchId
        : session.preferredMatchId;
      const participants = parsed.participants.map((entry) =>
        entry.uid === uid ? { ...entry, allowSubjective } : entry,
      );
      const nextQueue = assignQueueSlots(
        participants,
        schedule,
        preferredMatchId,
        parsed.activeMatch?.matchId,
      );
      transaction.set(ref, { participants, queue: serializeQueue(nextQueue) }, { mergeFields: ["participants", "queue"] });
      return { ...parsed, participants, queue: nextQueue };
    }),
  );
}

export async function leaveSharedQueue(session: Session, uid: string) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) {
        return { queue: [] as QueueEntry[], participants: [], activeMatch: null, scheduleState: null, collectionMode: null };
      }
      const parsed = parseQueueDoc(snapshot.data());
      const schedule = parsed.scheduleState?.matches.length ? parsed.scheduleState.matches : session.schedule;
      const preferredMatchId = parsed.scheduleState
        ? parsed.scheduleState.preferredMatchId
        : session.preferredMatchId;
      const remaining = parsed.participants.filter((entry) => entry.uid !== uid);
      const nextQueue = assignQueueSlots(
        remaining,
        schedule,
        preferredMatchId,
        parsed.activeMatch?.matchId,
      );
      transaction.set(
        ref,
        { participants: remaining, queue: serializeQueue(nextQueue) },
        { mergeFields: ["participants", "queue"] },
      );
      return { ...parsed, participants: remaining, queue: nextQueue };
    }),
  );
}

export async function publishSharedSchedule(session: Session) {
  const published = buildPublishedSchedule(session);
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      const parsed = parseQueueDoc(snapshot.data());
      // The lead publishes the day; connected clients fill its station roster.
      const day = new Date().toLocaleDateString("en-CA");
      const previousPlan = parsed.scheduleState?.eventKey === session.eventKey
        ? parsed.scheduleState.offlinePlan : undefined;
      published.offlinePlan = offlinePlanForDay(previousPlan, day);
      const nextQueue = assignQueueSlots(
        parsed.participants,
        published.matches,
        published.preferredMatchId,
        parsed.activeMatch?.matchId,
      );
      transaction.set(
        ref,
        {
          scheduleState: serializeScheduleState(published),
          participants: parsed.participants,
          queue: serializeQueue(nextQueue),
        },
        { mergeFields: ["scheduleState", "participants", "queue"] },
      );
      return { ...parsed, scheduleState: published, queue: nextQueue };
    }),
  );
}

export async function publishAbsentMarks(session: Session, absent: Record<string, number[]>) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      const parsed = parseQueueDoc(snapshot.data());
      const baseSchedule = parsed.scheduleState ?? buildPublishedSchedule(session);
      const nextScheduleState: PublishedSchedule = {
        ...baseSchedule,
        absent,
        updatedAt: Date.now(),
      };
      transaction.set(
        ref,
        { scheduleState: serializeScheduleState(nextScheduleState) },
        { mergeFields: ["scheduleState"] },
      );
      return { ...parsed, scheduleState: nextScheduleState };
    }),
  );
}

export async function registerOfflineStation(session: Session, uid: string) {
  return withTimeout(runTransaction(db, async (transaction) => {
    const ref = doc(db, "queue", "test");
    const snapshot = await transaction.get(ref);
    const published = parseQueueDoc(snapshot.data()).scheduleState;
    if (!published?.offlinePlan || published.eventKey !== session.eventKey) {
      throw new Error("The lead needs to publish this event's schedule first.");
    }
    const plan = reserveOfflineStation(
      published.offlinePlan,
      uid,
      formatPersonName(session.name) || session.name || uid,
      !!session.allowSubjective,
    );
    if (plan !== published.offlinePlan) transaction.update(ref, { "scheduleState.offlinePlan": plan });
    return { ...published, offlinePlan: plan };
  }));
}

export async function startQueuedMatch({
  session,
  leadUid,
  leadName,
}: {
  session: Session;
  leadUid: string;
  leadName: string;
}) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      const parsed = parseQueueDoc(snapshot.data());
      if (parsed.activeMatch) {
        throw new Error("A match is already active. End it before starting another.");
      }
      if (!parsed.queue.length) {
        throw new Error("No scouts are in the queue.");
      }
      const scheduleState = parsed.scheduleState ?? buildPublishedSchedule(session);
      const targetMatchId = parsed.queue[0][2];
      const toStart = parsed.queue.filter(([, , matchId]) => matchId === targetMatchId);
      const startedUids = new Set(toStart.map(([uid]) => uid));
      const nextActiveMatch: ActiveMatch = {
        id: crypto.randomUUID(),
        matchId: targetMatchId,
        startedAt: Date.now(),
        startedBy: leadUid,
        startedByName: leadName,
        assignments: Object.fromEntries(
          toStart.map(([uid, name, , team, mode]) => [
            uid,
            { team, name, mode: mode ?? "objective" },
          ]),
        ),
      };
      const remaining = parsed.participants.filter((entry) => !startedUids.has(entry.uid));
      const nextQueue = assignQueueSlots(
        remaining,
        scheduleState.matches,
        scheduleState.preferredMatchId,
        nextActiveMatch.matchId,
      );
      transaction.set(
        ref,
        {
          activeMatch: nextActiveMatch,
          participants: remaining,
          queue: serializeQueue(nextQueue),
          scheduleState: serializeScheduleState(scheduleState),
        },
        { mergeFields: ["activeMatch", "participants", "queue", "scheduleState"] },
      );
      return { activeMatch: nextActiveMatch, participants: remaining, queue: nextQueue, scheduleState };
    }),
  );
}

export async function endQueuedMatch(session: Session) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) return { activeMatch: null, participants: [], queue: [], scheduleState: null };
      const parsed = parseQueueDoc(snapshot.data());
      if (!parsed.activeMatch) return parsed;
      const baseSchedule = parsed.scheduleState ?? buildPublishedSchedule(session);
      const endedIdx = baseSchedule.matches.findIndex(
        (match) => match.id === parsed.activeMatch!.matchId,
      );
      const nextMatch = endedIdx >= 0 ? baseSchedule.matches[endedIdx + 1] : undefined;
      const nextScheduleState: PublishedSchedule = {
        ...baseSchedule,
        preferredMatchId: nextMatch?.id,
        updatedAt: Date.now(),
      };
      const nextQueue = assignQueueSlots(
        parsed.participants,
        nextScheduleState.matches,
        nextScheduleState.preferredMatchId,
        null,
      );
      transaction.set(
        ref,
        {
          activeMatch: null,
          participants: parsed.participants,
          queue: serializeQueue(nextQueue),
          scheduleState: serializeScheduleState(nextScheduleState),
        },
        { mergeFields: ["activeMatch", "participants", "queue", "scheduleState"] },
      );
      return { activeMatch: null, participants: parsed.participants, queue: nextQueue, scheduleState: nextScheduleState };
    }),
  );
}

// A timed-out write may still reach Firebase. Keep it queued for an identical retry.
export async function withTimeout<T>(request: Promise<T>, milliseconds = 12000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Firebase did not respond. Reports remain saved locally; retry when connected.")), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
