import { matchFields } from "./fields";
import { formatPersonName, type EventData, type Match, type Mode, type Report } from "./model";
import { matchLabel, compareMatches } from "./tba";
import { calculateOpr } from "./opr";
import { pitFields } from "./pit-fields";

export const eventReports = (reports: Report[], eventKey: string) =>
  reports.filter((report) => eventKey === "all" || (report.eventKey ?? "demo") === eventKey);
export const isYes = (value: unknown) => /^(yes|true)$/i.test(String(value ?? "").trim());
export const climbLevel = (value: unknown) => Number(String(value ?? "").match(/[1-3]/)?.[0] ?? 0);

export function defenseValue(value: unknown) {
  const scores: Record<string, number> = { None: 0, Poor: 1, Fair: 2, Good: 3, Excellent: 4 };
  return scores[String(value)] ?? Number(String(value ?? "").match(/^[0-4]/)?.[0] ?? 0);
}

export function overlapKey(report: Report) {
  return `${report.eventKey ?? "demo"}:${report.mode}:${report.matchId ?? "pit"}:${report.team}`;
}

export function overlappingReports(reports: Report[]) {
  const counts = new Map<string, number>();
  reports
    .filter((report) => report.mode !== "pit")
    .forEach((report) => counts.set(overlapKey(report), (counts.get(overlapKey(report)) ?? 0) + 1));
  return new Set([...counts].filter(([, count]) => count > 1).map(([key]) => key));
}

export function parseNumericValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value ?? "").trim();
  if (!text) return null;
  const match = text.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

export type FieldCatalogEntry = {
  mode: Mode;
  key: string;
  label: string;
};

export const ALL_SCOUT_FIELDS: FieldCatalogEntry[] = [
  ...matchFields.objective.map((field) => ({ mode: "objective" as const, key: field.key, label: field.label })),
  ...matchFields.subjective.map((field) => ({ mode: "subjective" as const, key: field.key, label: field.label })),
  ...pitFields.map((field) => ({ mode: "pit" as const, key: field.key, label: field.label })),
];

export const FIELD_LABELS: Record<string, string> = Object.fromEntries(
  ALL_SCOUT_FIELDS.map((field) => [field.key, field.label]),
);

export function formatFieldLabel(key: string): string {
  if (key === "autoCount") return "Number of autos";
  const auto = key.match(/^(?:auto_(\d+)_|auto(\d+)\.)(.+)$/);
  if (auto) return `Auto ${auto[1] ?? auto[2]}: ${(FIELD_LABELS[auto[3]] ?? auto[3]).replace(/:+$/, "")}`;
  return (FIELD_LABELS[key] ?? FIELD_LABELS[key.split(".").at(-1)!] ?? key.replace(/[._]/g, " ")).replace(/:+$/, "");
}

export type TeamSummary = {
  team: number;
  name: string;
  auto: number;
  autoMax: number;
  teleop: number;
  teleopMax: number;
  total: number;
  totalMax: number;
  totalMin: number;
  last3Total: number;
  fuelStdDev: number | null;
  consistency: number | null;
  matches: number;
  reports: number;
  climb: number;
  maxClimb: number;
  climbRate: number;
  autoClimbRate: number;
  sotmRate: number;
  defense: number;
  tippedRate: number;
  deadRate: number;
  pit: number;
  subjective: number;
  tbaRank: number | null;
  tbaRecord: string;
  localOpr: number | null;
  tbaOpr: number | null;
  tbaDpr: number | null;
  tbaCcwm: number | null;
  pitClimb: string;
  pitClimbLevel: number;
  underTrench: boolean;
  overBump: boolean;
  pitShootOnMove: boolean;
  pitPassFuel: boolean;
  pitHopper: number | null;
  pitHopperRaw: string;
  pitBps: number | null;
  pitBpsRaw: string;
  pitDefense: number | null;
  pitShooterType: string;
  pitAutoCount: number;
  pitAutoModify: string;
  pitReport: Report | null;
  teamReports: Report[];
  searchText: string;
};

export function summarizeTeams(
  reports: Report[],
  options?: {
    eventTeams?: { number: number; name: string }[];
    schedule?: Match[];
    eventData?: EventData;
    absent?: Record<string, number[]>;
  },
): TeamSummary[] {
  const objective = reports.filter((report) => report.mode === "objective");
  const teamNumbers = new Set<number>(reports.map((report) => report.team));
  for (const team of options?.eventTeams ?? []) {
    if (Number.isInteger(team.number) && team.number > 0) teamNumbers.add(team.number);
  }
  for (const match of options?.schedule ?? []) {
    for (const team of match.teams) {
      if (Number.isInteger(team) && team > 0) teamNumbers.add(team);
    }
  }

  const teamNames = new Map<number, string>();
  for (const team of options?.eventTeams ?? []) {
    teamNames.set(team.number, team.name);
  }

  const matchTimes = new Map<string, number>();
  options?.schedule?.forEach((match, idx) => {
    matchTimes.set(match.id, match.actualTime ?? match.time ?? idx);
  });

  const localOprMap = new Map<number, number>();
  if (options?.schedule?.length) {
    for (const row of calculateOpr(options.schedule.filter(match => (match.level ?? "qm") === "qm"), options.absent ?? {})) {
      if (Number.isFinite(row.opr)) localOprMap.set(row.team, row.opr);
    }
  }

  return [...teamNumbers]
    .map((team): TeamSummary => {
      const allForTeam = reports
        .filter((report) => report.team === team)
        .sort((a, b) => b.submittedAt - a.submittedAt);
      const entries = objective.filter((report) => report.team === team);
      const groups = new Map<string, Report[]>();
      entries.forEach((report) =>
        groups.set(overlapKey(report), [...(groups.get(overlapKey(report)) ?? []), report]),
      );
      const matchEntries = [...groups.entries()].sort(([keyA, groupA], [keyB, groupB]) => {
        const matchA = groupA[0]?.matchId ?? keyA;
        const matchB = groupB[0]?.matchId ?? keyB;
        const orderA = matchTimes.get(matchA) ?? groupA[0]?.submittedAt ?? 0;
        const orderB = matchTimes.get(matchB) ?? groupB[0]?.submittedAt ?? 0;
        return orderA - orderB;
      });
      const matches = matchEntries.map(([, group]) => group);
      // Each match gets equal weight; multiple observers of a match are averaged first.
      const average = (get: (report: Report) => number, subset = matches) =>
        subset.length
          ? subset.reduce(
              (sum, group) => sum + group.reduce((groupSum, report) => groupSum + get(report), 0) / group.length,
              0,
            ) / subset.length
          : 0;

      const matchTotals = matches.map(
        (group) =>
          group.reduce(
            (sum, report) => sum + Number(report.values.autoFuel ?? 0) + Number(report.values.teleopFuel ?? 0),
            0,
          ) / group.length,
      );
      const autoPerMatch = matches.map(
        (group) => group.reduce((sum, report) => sum + Number(report.values.autoFuel ?? 0), 0) / group.length,
      );
      const teleopPerMatch = matches.map(
        (group) => group.reduce((sum, report) => sum + Number(report.values.teleopFuel ?? 0), 0) / group.length,
      );
      const auto = average((report) => Number(report.values.autoFuel ?? 0));
      const teleop = average((report) => Number(report.values.teleopFuel ?? 0));
      const total = auto + teleop;
      const last3 = matches.slice(-3);
      const last3Total = average(
        (report) => Number(report.values.autoFuel ?? 0) + Number(report.values.teleopFuel ?? 0),
        last3,
      );
      const tippedRate = average((report) => Number(isYes(report.values.tipped))) * 100;
      const deadRate = average((report) => Number(isYes(report.values.dead))) * 100;
      const fuelStdDev =
        matchTotals.length >= 2
          ? Math.sqrt(
              matchTotals.reduce((sum, val) => sum + (val - total) ** 2, 0) / matchTotals.length,
            )
          : null;
      const consistency =
        fuelStdDev !== null
          ? Math.round(
              Math.max(
                0,
                Math.min(
                  100,
                  100 *
                    (1 - Math.min(1, fuelStdDev / Math.max(10, total))) *
                    Math.max(0, 1 - (deadRate + tippedRate * 0.5) / 100),
                ),
              ),
            )
          : null;

      const pitReports = allForTeam.filter((report) => report.mode === "pit");
      const latestPit = pitReports[0] ?? null;
      const subjReports = allForTeam.filter((report) => report.mode === "subjective");

      const sizeConstraints = String(latestPit?.values["size-constraints"] ?? "");
      const shootCaps = String(latestPit?.values["shooting-capabilities"] ?? "");
      const pitHopperRaw = String(latestPit?.values["fuel-hopper"] ?? "").trim();
      const pitBpsRaw = String(latestPit?.values.bps ?? "").trim();
      const pitClimb = String(latestPit?.values["climb-level"] ?? "").trim();

      const tbaKey = `frc${team}`;
      const rankRow = options?.eventData?.rankings?.[tbaKey];
      const name = teamNames.get(team) ?? `Team ${team}`;
      const record = rankRow ? `${rankRow.wins}-${rankRow.losses}-${rankRow.ties}` : "";

      const textChunks: string[] = [String(team), name];
      if (record) textChunks.push(record);
      for (const report of allForTeam) {
        textChunks.push(formatPersonName(report.scoutName), report.scoutName, report.mode, report.matchId ?? "pit");
        for (const [key, val] of Object.entries(report.values)) {
          const text = String(val ?? "").trim();
          if (text) textChunks.push(key, formatFieldLabel(key), text);
        }
      }

      return {
        team,
        name,
        auto,
        autoMax: autoPerMatch.length ? Math.max(...autoPerMatch) : 0,
        teleop,
        teleopMax: teleopPerMatch.length ? Math.max(...teleopPerMatch) : 0,
        total,
        totalMax: matchTotals.length ? Math.max(...matchTotals) : 0,
        totalMin: matchTotals.length ? Math.min(...matchTotals) : 0,
        last3Total,
        fuelStdDev,
        consistency,
        matches: matches.length,
        reports: entries.length,
        climb: average((report) => climbLevel(report.values.climb)),
        maxClimb: entries.length ? Math.max(...entries.map((report) => climbLevel(report.values.climb))) : 0,
        climbRate: average((report) => Number(climbLevel(report.values.climb) > 0)) * 100,
        autoClimbRate: average((report) => Number(isYes(report.values.autoClimb))) * 100,
        sotmRate: average((report) => Number(isYes(report.values.shootingOnMove))) * 100,
        defense: average((report) => defenseValue(report.values.defense)),
        tippedRate,
        deadRate,
        pit: pitReports.length,
        subjective: subjReports.length,
        tbaRank: rankRow?.rank ?? null,
        tbaRecord: record,
        localOpr: localOprMap.get(team) ?? null,
        tbaOpr: options?.eventData?.officialOprs?.[tbaKey] ?? null,
        tbaDpr: options?.eventData?.officialDprs?.[tbaKey] ?? null,
        tbaCcwm: options?.eventData?.officialCcwms?.[tbaKey] ?? null,
        pitClimb,
        pitClimbLevel: climbLevel(pitClimb),
        underTrench: sizeConstraints.includes("Trench"),
        overBump: sizeConstraints.includes("Bump"),
        pitShootOnMove: shootCaps.includes("Shoot on the Move"),
        pitPassFuel: shootCaps.includes("Pass Fuel"),
        pitHopper: parseNumericValue(pitHopperRaw),
        pitHopperRaw,
        pitBps: parseNumericValue(pitBpsRaw),
        pitBpsRaw,
        pitDefense: parseNumericValue(latestPit?.values["defense-rating"]),
        pitShooterType: String(latestPit?.values["shooter-type"] ?? "").trim(),
        pitAutoCount: Number(latestPit?.values.autoCount ?? 0),
        pitAutoModify: String(latestPit?.values["modify-autos"] ?? "").trim(),
        pitReport: latestPit,
        teamReports: allForTeam,
        searchText: textChunks.join(" \n ").toLowerCase(),
      };
    })
    .sort((a, b) => b.total - a.total || a.team - b.team);
}

export type RankWeights = {
  autoFuel: number;
  teleopFuel: number;
  climb: number;
  opr: number;
  defense: number;
  consistency: number;
  reliability: number;
  pitBonus: number;
};

export const RANK_PRESETS: Record<string, { label: string; weights: RankWeights }> = {
  balanced: {
    label: "Balanced",
    weights: { autoFuel: 1.5, teleopFuel: 1.0, climb: 2.0, opr: 1.0, defense: 1.0, consistency: 2.0, reliability: 2.0, pitBonus: 1.0 },
  },
  fuel: {
    label: "Auto + Fuel",
    weights: { autoFuel: 2.5, teleopFuel: 2.0, climb: 0.5, opr: 1.5, defense: 0, consistency: 1.5, reliability: 1.5, pitBonus: 1.0 },
  },
  climb: {
    label: "Endgame / Climb",
    weights: { autoFuel: 1.0, teleopFuel: 0.75, climb: 4.0, opr: 0.75, defense: 0.5, consistency: 2.0, reliability: 2.5, pitBonus: 0.5 },
  },
  defense: {
    label: "Defense / Support",
    weights: { autoFuel: 0.5, teleopFuel: 0.5, climb: 1.5, opr: 0.5, defense: 4.0, consistency: 2.5, reliability: 3.0, pitBonus: 2.0 },
  },
};

export function scoreTeam(row: TeamSummary, w: RankWeights): number | null {
  if (row.matches === 0) return null;
  const oprValue = row.localOpr ?? row.tbaOpr ?? 0;
  const pitCapabilities =
    (row.underTrench ? 4 : 0) +
    (row.pitShootOnMove ? 4 : 0) +
    (row.pitPassFuel ? 3 : 0) +
    (row.pitAutoCount > 0 ? Math.min(4, row.pitAutoCount) : 0);
  const consistencyBonus = row.consistency !== null ? (row.consistency / 100) * 16 * w.consistency : 0;
  const raw =
    row.auto * w.autoFuel +
    row.teleop * w.teleopFuel +
    (row.climb * 8 + (row.climbRate / 100) * 6) * w.climb +
    oprValue * 0.5 * w.opr +
    row.defense * 6 * w.defense +
    consistencyBonus +
    pitCapabilities * w.pitBonus -
    (row.deadRate * 0.4 + row.tippedRate * 0.25) * w.reliability;
  const evidenceFactor = row.matches / (row.matches + 2);
  const rating = raw * evidenceFactor;
  return Number.isFinite(rating) ? rating : null;
}

export type SortField =
  | "total"
  | "score"
  | "pickOrder"
  | "team"
  | "tbaRank"
  | "opr"
  | "localOpr"
  | "tbaOpr"
  | "auto"
  | "teleop"
  | "last3Total"
  | "totalMax"
  | "consistency"
  | "fuelStdDev"
  | "climb"
  | "climbRate"
  | "autoClimbRate"
  | "defense"
  | "sotmRate"
  | "deadRate"
  | "tippedRate"
  | "matches"
  | "pitHopper"
  | "pitBps"
  | "pitAutoCount"
  | "subjective";

export function sortMetricValue(
  row: TeamSummary,
  field: SortField,
  weights: RankWeights,
  starredOrder: number[] = [],
): number | null {
  switch (field) {
    case "pickOrder": {
      const idx = starredOrder.indexOf(row.team);
      return idx >= 0 ? idx + 1 : null;
    }
    case "score":
      return scoreTeam(row, weights);
    case "opr":
      return row.localOpr ?? row.tbaOpr;
    case "localOpr":
    case "tbaOpr":
    case "tbaRank":
    case "pitHopper":
    case "pitBps":
    case "consistency":
    case "fuelStdDev":
      return row[field];
    case "auto":
    case "teleop":
    case "total":
    case "last3Total":
    case "totalMax":
    case "climb":
      return row.matches > 0 ? row.maxClimb : null;
    case "climbRate":
    case "autoClimbRate":
    case "defense":
    case "sotmRate":
    case "deadRate":
    case "tippedRate":
      return row.matches > 0 ? row[field] : null;
    default:
      return row[field];
  }
}

export function compareTeams(
  a: TeamSummary,
  b: TeamSummary,
  field: SortField,
  asc: boolean,
  weights: RankWeights,
  starredOrder: number[] = [],
): number {
  const valA = sortMetricValue(a, field, weights, starredOrder);
  const valB = sortMetricValue(b, field, weights, starredOrder);
  if (valA === null && valB === null) return b.matches - a.matches || a.team - b.team;
  if (valA === null) return 1;
  if (valB === null) return -1;
  const primary = asc ? valA - valB : valB - valA;
  return primary || b.matches - a.matches || a.team - b.team;
}

export type FieldFilterRule = {
  fieldKey: string;
  op: "contains" | "gte" | "lte" | "yes";
  value: string;
};

export function extractFieldValues(report: Report, fieldKey: string): string[] {
  if (!fieldKey) {
    return Object.values(report.values).map((v) => String(v ?? "")).filter(Boolean);
  }
  const results: string[] = [];
  for (const [k, v] of Object.entries(report.values)) {
    const bare = k.replace(/^(?:auto_(\d+)_|auto(\d+)\.)/, "");
    if (k === fieldKey || bare === fieldKey) {
      const str = String(v ?? "").trim();
      if (str) results.push(str);
    }
  }
  return results;
}

export function matchesFieldRule(reports: Report[], rule: FieldFilterRule): boolean {
  if (!rule.fieldKey && !rule.value.trim()) return true;
  if (rule.op === "yes") {
    return reports.some((report) => extractFieldValues(report, rule.fieldKey).some((v) => isYes(v)));
  }
  const target = rule.value.trim();
  if (!target) return true;
  const targetLower = target.toLowerCase();
  const targetNum = Number(target);
  const values = reports.flatMap((report) => extractFieldValues(report, rule.fieldKey));
  if (rule.op === "contains") {
    return values.some((val) => val.toLowerCase().includes(targetLower));
  }
  if (!Number.isFinite(targetNum)) return false;
  const nums = values.map(parseNumericValue).filter((n): n is number => n !== null);
  if (!nums.length) return false;
  if (rule.op === "gte") return nums.some((n) => n >= targetNum);
  if (rule.op === "lte") return nums.some((n) => n <= targetNum);
  return true;
}

export function scoutRankings(reports: Report[]) {
  const scouts = new Map<
    string,
    { id: string; name: string; objective: number; subjective: number; pit: number; last: number }
  >();
  reports.forEach((report) => {
    const cleanName = formatPersonName(report.scoutName) || report.scoutName;
    const scoutKey = report.ownerUid?.trim() ? `account:${report.ownerUid}` : `device:${report.scoutId}`;
    const row = scouts.get(scoutKey) ?? {
      id: scoutKey,
      name: cleanName,
      objective: 0,
      subjective: 0,
      pit: 0,
      last: 0,
    };
    row[report.mode]++;
    if (report.submittedAt >= row.last) {
      row.last = report.submittedAt;
      row.name = cleanName;
    }
    scouts.set(scoutKey, row);
  });
  return [...scouts.values()]
    .map((row) => ({ ...row, total: row.objective + row.subjective + row.pit }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}


export function fuelHistory(reports: Report[], schedule: Match[]) {
  const byId = new Map(schedule.map(match => [match.id, match]));
  const groups = new Map<string, Report[]>();
  for (const report of reports.filter(r => r.mode === "objective")) {
    const key = overlapKey(report);
    groups.set(key, [...(groups.get(key) ?? []), report]);
  }
  return [...groups.values()].sort((a, b) => {
    const ma = byId.get(a[0].matchId ?? ""), mb = byId.get(b[0].matchId ?? "");
    return ma && mb ? compareMatches(ma, mb) : a[0].submittedAt - b[0].submittedAt;
  }).map(group => {
    const match = byId.get(group[0].matchId ?? "");
    const avg = (key: string) => group.reduce((sum, r) => sum + Number(r.values[key] ?? 0), 0) / group.length;
    return { match: match ? matchLabel(match) : group[0].matchId ?? "Match", auto: avg("autoFuel"), teleop: avg("teleopFuel") };
  });
}
