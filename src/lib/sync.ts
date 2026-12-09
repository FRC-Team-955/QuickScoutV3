import { deleteDoc, doc, runTransaction } from "firebase/firestore";
import { db } from "./firebase";
import {
  assignQueueSlots,
  type ActiveMatch,
  type Match,
  type PublishedSchedule,
  type QueueEntry,
  type Report,
  type Session,
} from "./model";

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
    return [uid, name || uid, match, team];
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const uid = String(record.uid ?? record.UID ?? "").trim();
    const name = String(record.name ?? "").trim();
    const match = String(record.match ?? record.matchId ?? "").trim();
    const team = Number(record.team);
    if (!uid || !match || !Number.isInteger(team) || team < 1) return null;
    return [uid, name || uid, match, team];
  }
  return null;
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
    matches: session.schedule,
    teams: event?.teams ?? [],
    updatedAt: event?.updatedAt || Date.now(),
  };
  if (session.preferredMatchId) schedule.preferredMatchId = session.preferredMatchId;
  return schedule;
}

function serializeScheduleState(schedule: PublishedSchedule): Record<string, unknown> {
  const out: Record<string, unknown> = {
    eventKey: schedule.eventKey,
    eventName: schedule.eventName,
    matches: schedule.matches.map(compactMatch),
    teams: schedule.teams.map((team) => ({ number: team.number, name: team.name })),
    updatedAt: schedule.updatedAt,
  };
  if (schedule.preferredMatchId) out.preferredMatchId = schedule.preferredMatchId;
  return out;
}

export function parseQueueDoc(data: Record<string, unknown> | undefined): {
  queue: QueueEntry[];
  activeMatch: ActiveMatch | null;
  scheduleState: PublishedSchedule | null;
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
        matches: s.matches as Match[],
        teams: Array.isArray(s.teams) ? (s.teams as PublishedSchedule["teams"]) : [],
        preferredMatchId: typeof s.preferredMatchId === "string" ? s.preferredMatchId : undefined,
        updatedAt: Number(s.updatedAt ?? 0),
      };
    }
  }
  return { queue, activeMatch, scheduleState };
}

export async function joinSharedQueue(session: Session, uid: string) {
  const scoutName = session.name.trim();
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
      const participants = parsed.queue.map(([entryUid, entryName]) => ({
        uid: entryUid,
        name: entryName,
      }));
      if (!participants.some((entry) => entry.uid === uid)) {
        participants.push({ uid, name: scoutName });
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
      transaction.set(ref, { queue: serializeQueue(nextQueue) }, { merge: true });
      return { ...parsed, queue: nextQueue };
    }),
  );
}

export async function leaveSharedQueue(session: Session, uid: string) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) {
        return { queue: [] as QueueEntry[], activeMatch: null, scheduleState: null };
      }
      const parsed = parseQueueDoc(snapshot.data());
      const schedule = parsed.scheduleState?.matches.length ? parsed.scheduleState.matches : session.schedule;
      const preferredMatchId = parsed.scheduleState
        ? parsed.scheduleState.preferredMatchId
        : session.preferredMatchId;
      const remaining = parsed.queue
        .filter(([entryUid]) => entryUid !== uid)
        .map(([entryUid, entryName]) => ({ uid: entryUid, name: entryName }));
      const nextQueue = assignQueueSlots(
        remaining,
        schedule,
        preferredMatchId,
        parsed.activeMatch?.matchId,
      );
      transaction.set(ref, { queue: serializeQueue(nextQueue) }, { merge: true });
      return { ...parsed, queue: nextQueue };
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
      const participants = parsed.queue.map(([entryUid, entryName]) => ({
        uid: entryUid,
        name: entryName,
      }));
      const nextQueue = assignQueueSlots(
        participants,
        published.matches,
        published.preferredMatchId,
        parsed.activeMatch?.matchId,
      );
      transaction.set(
        ref,
        {
          scheduleState: serializeScheduleState(published),
          queue: serializeQueue(nextQueue),
        },
        { merge: true },
      );
      return { ...parsed, scheduleState: published, queue: nextQueue };
    }),
  );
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
      const toStart = parsed.queue.filter(([, , matchId]) => matchId === targetMatchId).slice(0, 6);
      const startedUids = new Set(toStart.map(([uid]) => uid));
      const nextActiveMatch: ActiveMatch = {
        id: crypto.randomUUID(),
        matchId: targetMatchId,
        startedAt: Date.now(),
        startedBy: leadUid,
        startedByName: leadName,
        assignments: Object.fromEntries(
          toStart.map(([uid, name, , team]) => [uid, { team, name }]),
        ),
      };
      const remaining = parsed.queue
        .filter(([uid]) => !startedUids.has(uid))
        .map(([uid, name]) => ({ uid, name }));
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
          queue: serializeQueue(nextQueue),
          scheduleState: serializeScheduleState(scheduleState),
        },
        { merge: true },
      );
      return { activeMatch: nextActiveMatch, queue: nextQueue, scheduleState };
    }),
  );
}

export async function endQueuedMatch(session: Session) {
  return withTimeout(
    runTransaction(db, async (transaction) => {
      const ref = doc(db, "queue", "test");
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) return { activeMatch: null, queue: [], scheduleState: null };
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
      const remaining = parsed.queue.map(([uid, name]) => ({ uid, name }));
      const nextQueue = assignQueueSlots(
        remaining,
        nextScheduleState.matches,
        nextScheduleState.preferredMatchId,
        null,
      );
      transaction.set(
        ref,
        {
          activeMatch: null,
          queue: serializeQueue(nextQueue),
          scheduleState: serializeScheduleState(nextScheduleState),
        },
        { merge: true },
      );
      return { activeMatch: null, queue: nextQueue, scheduleState: nextScheduleState };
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
