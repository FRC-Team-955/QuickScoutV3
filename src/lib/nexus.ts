// Adapted from V2's Nexus client. Refresh is explicit; collection mode blocks requests.
export type NexusStatus = {
  eventKey: string;
  dataAsOfTime?: number;
  nowQueuing: string | null;
  matches: {
    label: string;
    status?: string | null;
    redTeams?: string[];
    blueTeams?: string[];
    times?: { estimatedQueueTime?: number | null };
  }[];
};
export async function fetchNexus(eventKey: string, signal: AbortSignal, apiKey = import.meta.env.VITE_NEXUS_API_KEY): Promise<NexusStatus> {
  if (!apiKey) throw new Error("Add a Nexus key in the queue information section to load queue times.");
  const response = await fetch(`https://frc.nexus/api/v1/event/${encodeURIComponent(eventKey)}`, {
    headers: { "Nexus-Api-Key": apiKey },
    signal,
  });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "No live Nexus data for this event. It may have ended or may not use Nexus."
        : `Nexus returned ${response.status}.`,
    );
  const status = parseNexus({ ...await response.json(), eventKey });
  if (!status) throw new Error("Nexus returned invalid queue data.");
  return status;
}
export function parseNexus(value: unknown): NexusStatus | null {
  if (!value || typeof value !== "object") return null;
  const data = value as NexusStatus;
  if (typeof data.eventKey !== "string" || !Array.isArray(data.matches) ||
      !(data.nowQueuing === null || typeof data.nowQueuing === "string")) return null;
  if (data.dataAsOfTime !== undefined && typeof data.dataAsOfTime !== "number") return null;
  for (const match of data.matches) {
    if (!match || typeof match.label !== "string" || (match.status != null && typeof match.status !== "string")) return null;
    if ([match.redTeams, match.blueTeams].some(teams => teams !== undefined && (!Array.isArray(teams) || !teams.every(team => typeof team === "string")))) return null;
    if (match.times !== undefined && (!match.times || typeof match.times !== "object" ||
      (match.times.estimatedQueueTime != null && typeof match.times.estimatedQueueTime !== "number"))) return null;
  }
  return {
    eventKey: data.eventKey, nowQueuing: data.nowQueuing,
    ...(data.dataAsOfTime !== undefined ? { dataAsOfTime: data.dataAsOfTime } : {}),
    matches: data.matches.map(match => ({
      label: match.label,
      ...(match.status != null ? { status: match.status } : {}),
      ...(match.redTeams ? { redTeams: match.redTeams } : {}),
      ...(match.blueTeams ? { blueTeams: match.blueTeams } : {}),
      ...(match.times?.estimatedQueueTime != null ? { times: { estimatedQueueTime: match.times.estimatedQueueTime } } : {}),
    })),
  };
}

export function formatCountdown(time: number, now: number) {
  const milliseconds = time < 10000000000 ? time * 1000 : time;
  const seconds = Math.max(0, Math.ceil((milliseconds - now) / 1000));
  return seconds ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : "Queue time reached";
}
