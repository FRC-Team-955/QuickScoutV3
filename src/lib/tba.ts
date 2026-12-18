// Adapted from V2's TBA client. Credentials stay in local configuration.
import type { EventData, Match } from "./model";

type TbaMatch = {
  key: string;
  match_number: number;
  set_number: number;
  comp_level: string;
  time: number | null;
  predicted_time: number | null;
  actual_time: number | null;
  alliances: { red: { team_keys: string[]; score: number }; blue: { team_keys: string[]; score: number } };
  score_breakdown?: { red: Record<string, unknown>; blue: Record<string, unknown> };
};
const levels: Record<string, string> = {
  qm: "Qual",
  ef: "Eighthfinal",
  qf: "Quarterfinal",
  sf: "Semifinal",
  f: "Final",
};
const order = ["qm", "ef", "qf", "sf", "f"];
export const matchLabel = (match: Match) => match.label ?? `Qual ${match.number}`;
export const played = (match: Match) => (match.redScore ?? -1) >= 0 && (match.blueScore ?? -1) >= 0;
export const teamNumber = (key: string) => Number(key.replace(/^frc/, ""));

export function compareMatches(a: Match, b: Match) {
  return order.indexOf(a.level ?? "qm") - order.indexOf(b.level ?? "qm")
    || ((a.level ?? "qm") === "qm" ? a.number - b.number
      : (a.setNumber ?? 0) - (b.setNumber ?? 0) || a.number - b.number);
}

export function normalizeMatches(matches: TbaMatch[]): Match[] {
  return matches
    .map((match) => ({
      id: match.key,
      number: match.match_number,
      setNumber: match.set_number,
      level: match.comp_level,
      label:
        match.comp_level === "qm"
          ? `Qual ${match.match_number}`
          : `${levels[match.comp_level] ?? match.comp_level} ${match.set_number}-${match.match_number}`,
      teams: [...match.alliances.red.team_keys, ...match.alliances.blue.team_keys].map(teamNumber),
      redTeams: match.alliances.red.team_keys.map(teamNumber),
      blueTeams: match.alliances.blue.team_keys.map(teamNumber),
      redScore: match.alliances.red.score,
      blueScore: match.alliances.blue.score,
      time: match.predicted_time ?? match.time,
      actualTime: match.actual_time,
      redBreakdown: match.score_breakdown?.red,
      blueBreakdown: match.score_breakdown?.blue,
    }))
    .sort(compareMatches);
}

export async function fetchEvent(key: string, signal: AbortSignal, apiKey = import.meta.env.VITE_TBA_API_KEY): Promise<EventData> {
  if (!apiKey) throw new Error("Connect The Blue Alliance in Lead desk → Event setup before loading an event.");
  if (!/^\d{4}[a-z0-9]+$/.test(key)) throw new Error("Use a TBA event key, for example 2026joh.");
  async function get<T>(path: string): Promise<T> {
    const response = await fetch(`https://www.thebluealliance.com/api/v3/event/${key}${path}`, {
      headers: { "X-TBA-Auth-Key": apiKey },
      signal,
    });
    if (!response.ok) throw new Error(`TBA returned ${response.status}. Cached data is unchanged.`);
    return response.json() as Promise<T>;
  }
  type TbaOprs = { oprs?: Record<string, number>; dprs?: Record<string, number>; ccwms?: Record<string, number> };
  type TbaRankings = {
    rankings?: {
      team_key: string;
      rank: number;
      record?: { wins: number; losses: number; ties: number };
      sort_orders?: number[];
    }[];
  };
  const [event, rawMatches, teams, oprs, rankings] = await Promise.all([
    get<{ name: string; webcasts?: EventData["webcasts"] }>(""),
    get<TbaMatch[]>("/matches"),
    get<{ team_number: number; nickname?: string }[]>("/teams/simple"),
    get<TbaOprs>("/oprs").catch(() => null),
    get<TbaRankings>("/rankings").catch(() => null),
  ]);
  const rankingMap = Object.fromEntries(
    (rankings?.rankings ?? []).map((row) => [
      row.team_key,
      {
        rank: row.rank,
        wins: row.record?.wins ?? 0,
        losses: row.record?.losses ?? 0,
        ties: row.record?.ties ?? 0,
        rp: row.sort_orders?.[0],
      },
    ]),
  );
  return {
    key,
    name: event.name,
    updatedAt: Date.now(),
    matches: normalizeMatches(rawMatches),
    teams: teams
      .map((team) => ({ number: team.team_number, name: team.nickname ?? `Team ${team.team_number}` }))
      .sort((a, b) => a.number - b.number),
    webcasts: event.webcasts ?? [],
    officialOprs: oprs?.oprs ?? {},
    officialDprs: oprs?.dprs ?? {},
    officialCcwms: oprs?.ccwms ?? {},
    rankings: rankingMap,
    warnings: oprs ? [] : ["Official OPR is unavailable."],
  };
}

// V2's webcast URL builder, with URL encoding for provider identifiers.
export function buildStreamUrl(webcast?: EventData["webcasts"][number]): string | null {
  if (!webcast) return null;
  if (webcast.type === "youtube")
    return `https://www.youtube.com/embed/${encodeURIComponent(webcast.channel)}?autoplay=1&mute=1&playsinline=1`;
  if (webcast.type === "twitch")
    return `https://player.twitch.tv/?channel=${encodeURIComponent(webcast.channel)}&parent=${encodeURIComponent(window.location.hostname)}`;
  if (webcast.type === "livestream")
    return `https://livestream.com/events/${encodeURIComponent(webcast.file ?? webcast.channel)}`;
  return null;
}


export function youtubeVideoId(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return null;
    const host = url.hostname.replace(/^www\./, "");
    const id = host === "youtu.be" ? url.pathname.slice(1)
      : ["youtube.com", "m.youtube.com"].includes(host)
        ? url.searchParams.get("v") ?? url.pathname.match(/^\/(?:live|embed)\/([^/]+)$/)?.[1] : null;
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}
