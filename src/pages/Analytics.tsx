import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { ArrowDownUp, Ban, Pencil, Plus, SlidersHorizontal, Star, Trash2, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Metric from "@/components/Metric";
import TeamDossierCard from "@/components/TeamDossierCard";
import {
  ALL_SCOUT_FIELDS,
  eventReports,
  formatFieldLabel,
  matchesFieldRule,
  overlapKey,
  overlappingReports,
  RANK_PRESETS,
  scoreTeam,
  summarizeTeams,
  type FieldFilterRule,
  type RankWeights,
  type TeamSummary,
} from "@/lib/analytics";
import { deleteReportFromServer } from "@/lib/sync";
import { matchLabel, played } from "@/lib/tba";
import { download, reportCsv, teamSummaryCsv } from "@/lib/transfer";
import type { Mode, Report, Session } from "@/lib/model";
import type { ChangeSession } from "@/lib/use-session";

const tooltip = { background: "#17212d", border: "1px solid #334155", borderRadius: 12, color: "#f1f5f9" };
const number = (value: number) => value.toFixed(1);

type ViewTab = "teams" | "matchup" | "charts" | "reports";
type SortField =
  | "score"
  | "team"
  | "tbaRank"
  | "localOpr"
  | "tbaOpr"
  | "total"
  | "auto"
  | "teleop"
  | "last3Total"
  | "totalMax"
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

const SORT_LABELS: Record<SortField, string> = {
  score: "Weighted priority score",
  total: "Average fuel",
  auto: "Auto fuel",
  teleop: "Teleop fuel",
  last3Total: "Last 3 matches fuel",
  totalMax: "Peak match fuel",
  localOpr: "Local OPR",
  tbaOpr: "TBA OPR",
  tbaRank: "TBA rank",
  climb: "Avg climb level",
  climbRate: "Climb success %",
  autoClimbRate: "Auto climb %",
  defense: "Defense rating",
  sotmRate: "Shoot on move %",
  deadRate: "Dead %",
  tippedRate: "Tipped %",
  matches: "Matches scouted",
  pitHopper: "Pit hopper size",
  pitBps: "Pit BPS",
  pitAutoCount: "Pit auto count",
  subjective: "Subjective count",
  team: "Team number",
};

function sortMetricValue(row: TeamSummary, field: SortField, weights: RankWeights): number {
  switch (field) {
    case "score":
      return scoreTeam(row, weights);
    case "tbaRank":
      return row.tbaRank ?? 9999;
    case "localOpr":
      return row.localOpr ?? -999;
    case "tbaOpr":
      return row.tbaOpr ?? -999;
    case "pitHopper":
      return row.pitHopper ?? -1;
    case "pitBps":
      return row.pitBps ?? -1;
    default:
      return row[field];
  }
}

export default function Analytics({
  session,
  change,
  saving,
  initialTeam = "",
  isLead = false,
  network = false,
  onServerContact,
}: {
  session: Session;
  change: ChangeSession;
  saving: boolean;
  initialTeam?: string;
  isLead?: boolean;
  network?: boolean;
  onServerContact?: () => void;
}) {
  const parsedInitial = Number(initialTeam);
  const [view, setView] = useState<ViewTab>("teams");
  const [reportMode, setReportMode] = useState<"all" | Mode>("all");
  const [chart, setChart] = useState<"fuel" | "bubble">("fuel");
  const [search, setSearch] = useState("");
  const [scout, setScout] = useState("");
  const [eventKey, setEventKey] = useState(session.eventKey);
  const [reportSort, setReportSort] = useState("newest");
  const [json, setJson] = useState(false);
  const [remove, setRemove] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [actionError, setActionError] = useState("");
  const [dossierTeam, setDossierTeam] = useState<number | null>(
    Number.isInteger(parsedInitial) && parsedInitial > 0 ? parsedInitial : null,
  );

  // Powerful search, ranking weights, filters, and picklist toggles
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [preset, setPreset] = useState<string>("balanced");
  const [weights, setWeights] = useState<RankWeights>(RANK_PRESETS.balanced.weights);
  const [sortBy, setSortBy] = useState<SortField>("score");
  const [sortAsc, setSortAsc] = useState(false);
  const [showRuledOut, setShowRuledOut] = useState(false);
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [minMatches, setMinMatches] = useState(0);
  const [maxDeadRate, setMaxDeadRate] = useState<number | "">("");
  const [minClimb, setMinClimb] = useState(0);
  const [pitFilters, setPitFilters] = useState({
    trench: false,
    bump: false,
    sotm: false,
    pass: false,
    hasPit: false,
    hasSubj: false,
  });
  const [fieldRules, setFieldRules] = useState<FieldFilterRule[]>([]);
  const [draftRule, setDraftRule] = useState<FieldFilterRule>({
    fieldKey: "notes",
    op: "contains",
    value: "",
  });

  const defaultMatchupId = useMemo(() => {
    const nextHome = session.schedule.find((m) => m.teams.includes(session.homeTeam) && !played(m));
    const nextAny = session.schedule.find((m) => !played(m));
    return nextHome?.id ?? nextAny?.id ?? session.schedule[0]?.id ?? "";
  }, [session.schedule, session.homeTeam]);
  const [matchupId, setMatchupId] = useState(defaultMatchupId);

  const online = network;
  const teamFlags = session.teamFlags ?? {};
  const activeEventData = eventKey === "all" ? session.events[session.eventKey] : session.events[eventKey];
  const activeSchedule = eventKey === session.eventKey ? session.schedule : (activeEventData?.matches ?? []);

  async function toggleTeamFlag(teamNumber: number, nextFlag: "star" | "out") {
    if (!isLead) return;
    await change((current) => {
      const currentFlags = { ...(current.teamFlags ?? {}) };
      if (currentFlags[teamNumber] === nextFlag) {
        delete currentFlags[teamNumber];
      } else {
        currentFlags[teamNumber] = nextFlag;
      }
      return { ...current, teamFlags: currentFlags };
    });
  }

  async function startEdit(report: Report) {
    setActionError("");
    if (session.draft && session.draft.id !== report.id) {
      setActionError("Finish or discard your active draft on the Scouting tab before editing another report.");
      return;
    }
    const returnTo = window.location.hash.slice(1) || "analytics";
    const saved = await change((current) => {
      if (current.draft && current.draft.id !== report.id) {
        throw new Error("Finish or discard your active draft before editing another report.");
      }
      return {
        ...current,
        draft: {
          id: report.id,
          mode: report.mode,
          matchId: report.matchId,
          team: report.team,
          values: { ...report.values },
          eventKey: report.eventKey,
          ownerUid: report.ownerUid,
          returnTo,
        },
      };
    });
    if (saved) {
      setDossierTeam(null);
      window.location.hash = report.mode === "pit" ? "pit" : "scouting";
    }
  }

  async function handleDelete(report: Report) {
    setActionError("");
    const pendingOnly = session.outbox.includes(report.id);
    if (!isLead && !pendingOnly) {
      setActionError("Only the scout lead can delete synced reports.");
      return;
    }
    if (!pendingOnly && !online) {
      setActionError("Connect to delete a synced report from Firebase.");
      return;
    }
    if (isLead && online) {
      setDeletingId(report.id);
      try {
        await deleteReportFromServer(report.id);
        onServerContact?.();
      } catch (error) {
        setActionError(error instanceof Error ? error.message : String(error));
        setDeletingId("");
        return;
      }
    }
    const saved = await change((current) => ({
      ...current,
      reports: current.reports.filter((item) => item.id !== report.id),
      outbox: current.outbox.filter((id) => id !== report.id),
      draft: current.draft?.id === report.id ? null : current.draft,
    }));
    setDeletingId("");
    if (saved) setRemove("");
  }

  const events = [
    ...new Set([session.eventKey, ...session.reports.map((report) => report.eventKey ?? "demo")]),
  ];

  const scopedReports = useMemo(
    () =>
      eventReports(session.reports, eventKey).filter(
        (report) => !scout.trim() || report.scoutName.toLowerCase().includes(scout.trim().toLowerCase()),
      ),
    [session.reports, eventKey, scout],
  );

  const allTeamStats = useMemo(
    () =>
      summarizeTeams(scopedReports, {
        eventTeams: eventKey === "all" ? undefined : activeEventData?.teams,
        schedule: eventKey === "all" ? session.schedule : activeSchedule,
        eventData: activeEventData,
        absent: session.absent,
      }),
    [scopedReports, eventKey, activeEventData, session.schedule, activeSchedule, session.absent],
  );

  const searchTerms = useMemo(() => {
    const raw = search.trim().toLowerCase();
    if (!raw) return { numbers: [] as string[], text: "" };
    const commaNumbers = raw
      .split(/[,\s]+/)
      .filter((part) => /^\d+$/.test(part));
    const isPureTeamList = commaNumbers.length > 0 && raw.replace(/[\d,\s]+/g, "") === "";
    return {
      numbers: isPureTeamList ? commaNumbers : [],
      text: isPureTeamList ? "" : raw,
    };
  }, [search]);

  const activeFilterCount =
    (minMatches > 0 ? 1 : 0) +
    (maxDeadRate !== "" ? 1 : 0) +
    (minClimb > 0 ? 1 : 0) +
    Object.values(pitFilters).filter(Boolean).length +
    fieldRules.length +
    (scout.trim() ? 1 : 0);

  const filteredTeams = useMemo(() => {
    const filtered = allTeamStats.filter((row) => {
      const flag = isLead ? teamFlags[row.team] : undefined;
      if (isLead && !showRuledOut && flag === "out") return false;
      if (isLead && onlyStarred && flag !== "star") return false;
      if (searchTerms.numbers.length && !searchTerms.numbers.includes(String(row.team))) return false;
      if (searchTerms.text && !row.searchText.includes(searchTerms.text)) return false;
      if (row.matches < minMatches) return false;
      if (maxDeadRate !== "" && row.matches > 0 && row.deadRate > maxDeadRate) return false;
      if (minClimb > 0 && row.climb < minClimb && row.maxClimb < minClimb) return false;
      if (pitFilters.trench && !row.underTrench) return false;
      if (pitFilters.bump && !row.overBump) return false;
      if (pitFilters.sotm && !row.pitShootOnMove && row.sotmRate <= 0) return false;
      if (pitFilters.pass && !row.pitPassFuel) return false;
      if (pitFilters.hasPit && row.pit === 0) return false;
      if (pitFilters.hasSubj && row.subjective === 0) return false;
      for (const rule of fieldRules) {
        if (!matchesFieldRule(row.teamReports, rule)) return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      const valA = sortMetricValue(a, sortBy, weights);
      const valB = sortMetricValue(b, sortBy, weights);
      const primary = sortAsc ? valA - valB : valB - valA;
      return primary || a.team - b.team;
    });
  }, [
    allTeamStats,
    isLead,
    teamFlags,
    showRuledOut,
    onlyStarred,
    searchTerms,
    minMatches,
    maxDeadRate,
    minClimb,
    pitFilters,
    fieldRules,
    sortBy,
    sortAsc,
    weights,
  ]);

  const matchingTeamNumbers = useMemo(
    () => new Set(filteredTeams.map((row) => row.team)),
    [filteredTeams],
  );

  const reportList = useMemo(() => {
    const list = scopedReports.filter((report) => {
      if (reportMode !== "all" && report.mode !== reportMode) return false;
      if (searchTerms.numbers.length && !searchTerms.numbers.includes(String(report.team))) return false;
      if (searchTerms.text) {
        const text = [
          report.team,
          report.scoutName,
          report.mode,
          report.matchId ?? "pit",
          ...Object.entries(report.values).flatMap(([k, v]) => [k, formatFieldLabel(k), v]),
        ]
          .join(" ")
          .toLowerCase();
        if (!text.includes(searchTerms.text)) return false;
      }
      if (fieldRules.length && !fieldRules.every((rule) => matchesFieldRule([report], rule))) {
        return false;
      }
      if (activeFilterCount > 0 && !matchingTeamNumbers.has(report.team)) return false;
      return true;
    });

    return [...list].sort((a, b) =>
      reportSort === "oldest"
        ? a.submittedAt - b.submittedAt
        : reportSort === "team"
          ? a.team - b.team
          : reportSort === "fuel"
            ? Number(b.values.autoFuel ?? 0) +
              Number(b.values.teleopFuel ?? 0) -
              Number(a.values.autoFuel ?? 0) -
              Number(a.values.teleopFuel ?? 0)
            : b.submittedAt - a.submittedAt,
    );
  }, [scopedReports, reportMode, searchTerms, fieldRules, activeFilterCount, matchingTeamNumbers, reportSort]);

  const overlaps = useMemo(() => overlappingReports(scopedReports), [scopedReports]);

  const singleSelectedTeam = useMemo(() => {
    if (searchTerms.numbers.length === 1) {
      const n = Number(searchTerms.numbers[0]);
      return allTeamStats.find((t) => t.team === n) ?? null;
    }
    if (filteredTeams.length === 1) return filteredTeams[0];
    return null;
  }, [searchTerms.numbers, allTeamStats, filteredTeams]);

  const chartTeams = filteredTeams.filter((row) => row.matches > 0);
  const barChartTeams = chartTeams.slice(0, 20);

  const singleTeamObjective = useMemo(() => {
    if (!singleSelectedTeam) return [];
    return singleSelectedTeam.teamReports
      .filter((r) => r.mode === "objective")
      .sort((a, b) => a.submittedAt - b.submittedAt);
  }, [singleSelectedTeam]);

  const trend = singleTeamObjective.map((report, index) => ({
    observation: index + 1,
    auto: Number(report.values.autoFuel ?? 0),
    teleop: Number(report.values.teleopFuel ?? 0),
    team: report.team,
  }));

  const bins = new Map<number, number>();
  singleTeamObjective.forEach((report) => {
    const bucket =
      Math.floor((Number(report.values.autoFuel ?? 0) + Number(report.values.teleopFuel ?? 0)) / 25) * 25;
    bins.set(bucket, (bins.get(bucket) ?? 0) + 1);
  });
  const distribution = [...bins]
    .sort(([a], [b]) => a - b)
    .map(([start, reports]) => ({ fuel: `${start}–${start + 24}`, reports }));

  const average = (key: "total" | "climbRate" | "defense") =>
    chartTeams.length ? chartTeams.reduce((sum, item) => sum + item[key], 0) / chartTeams.length : 0;

  const dossierIndex =
    dossierTeam !== null ? filteredTeams.findIndex((row) => row.team === dossierTeam) : -1;
  const activeDossier =
    dossierTeam !== null
      ? (filteredTeams[dossierIndex] ?? allTeamStats.find((row) => row.team === dossierTeam) ?? null)
      : null;

  const matchupObj =
    session.schedule.find((m) => m.id === matchupId) ??
    session.schedule.find((m) => m.id === defaultMatchupId) ??
    session.schedule[0];
  const statsByTeam = new Map(allTeamStats.map((row) => [row.team, row]));

  function toggleHeaderSort(field: SortField) {
    if (sortBy === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortBy(field);
      setSortAsc(field === "team" || field === "tbaRank" || field === "deadRate" || field === "tippedRate");
    }
  }

  function applyPreset(key: string) {
    setPreset(key);
    if (RANK_PRESETS[key]) {
      setWeights(RANK_PRESETS[key].weights);
      setSortBy("score");
      setSortAsc(false);
    }
  }

  function updateWeight(key: keyof RankWeights, val: number) {
    setPreset("custom");
    setWeights((curr) => ({ ...curr, [key]: val }));
    setSortBy("score");
    setSortAsc(false);
  }

  function addFieldRule() {
    if (draftRule.op !== "yes" && !draftRule.value.trim()) return;
    setFieldRules((curr) => [...curr, draftRule]);
    setDraftRule((curr) => ({ ...curr, value: "" }));
  }

  function clearAllFilters() {
    setSearch("");
    setScout("");
    setMinMatches(0);
    setMaxDeadRate("");
    setMinClimb(0);
    setPitFilters({ trench: false, bump: false, sotm: false, pass: false, hasPit: false, hasSubj: false });
    setFieldRules([]);
    setOnlyStarred(false);
  }

  const sortIndicator = (field: SortField) =>
    sortBy === field ? (sortAsc ? " ↑" : " ↓") : "";

  return (
    <div className="space-y-5">
      <div className="page-heading">
        <div>
          <h2>Scouting analytics</h2>
          <p>
            {filteredTeams.length} teams shown · {scopedReports.length} reports
            {isLead && Object.values(teamFlags).filter((f) => f === "out").length > 0 &&
              ` · ${Object.values(teamFlags).filter((f) => f === "out").length} ruled out`}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={view === "reports" ? !reportList.length : !filteredTeams.length}
          onClick={() => {
            if (view === "reports") {
              download(`quickscout-${eventKey}-reports.csv`, reportCsv(reportList), "text/csv;charset=utf-8");
            } else {
              download(`quickscout-${eventKey}-teams.csv`, teamSummaryCsv(filteredTeams), "text/csv;charset=utf-8");
            }
          }}
        >
          {view === "reports" ? "Export reports CSV" : "Export teams CSV"}
        </Button>
      </div>

      <div className="view-tabs">
        {([
          ["teams", `Team ranking (${filteredTeams.length})`],
          ["matchup", "Matchup brief"],
          ["charts", "Charts"],
          ["reports", `Reports (${reportList.length})`],
        ] as const).map(([key, label]) => (
          <button key={key} aria-pressed={view === key} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </div>

      {/* Compact Always-Clean Control Strip */}
      <div className="space-y-3">
        <div className="filter-bar">
          <label className="flex-1 min-w-[220px]">
            Search team or any note / text field
            <Input
              placeholder="e.g. 2471, 955, brownout, turret, trench, climb"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label>
            Event
            <select className="field" value={eventKey} onChange={(event) => setEventKey(event.target.value)}>
              <option value="all">All events</option>
              {events.map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
          <label>
            Sort by
            <div className="flex gap-1.5">
              <select
                className="field"
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as SortField)}
              >
                {Object.entries(SORT_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                type="button"
                aria-label="Toggle sort direction"
                onClick={() => setSortAsc((prev) => !prev)}
              >
                <ArrowDownUp size={15} />
              </Button>
            </div>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={weightsOpen ? "secondary" : "outline"}
            onClick={() => setWeightsOpen((open) => !open)}
          >
            <SlidersHorizontal size={14} />
            Rank weights: {preset === "custom" ? "Custom" : RANK_PRESETS[preset].label}
          </Button>
          <Button
            size="sm"
            variant={filtersOpen || activeFilterCount > 0 ? "secondary" : "outline"}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </Button>
          {isLead && (
            <>
              <Button
                size="sm"
                variant={onlyStarred ? "default" : "outline"}
                onClick={() => setOnlyStarred((prev) => !prev)}
              >
                <Star size={14} />
                Starred ({Object.values(teamFlags).filter((f) => f === "star").length})
              </Button>
              <Button
                size="sm"
                variant={showRuledOut ? "secondary" : "outline"}
                onClick={() => setShowRuledOut((prev) => !prev)}
              >
                <Ban size={14} />
                {showRuledOut ? "Showing ruled out" : "Hide ruled out"}
              </Button>
            </>
          )}
          {(activeFilterCount > 0 || search || (isLead && onlyStarred)) && (
            <Button size="sm" variant="ghost" onClick={clearAllFilters}>
              Clear filters
            </Button>
          )}
        </div>

        {weightsOpen && (
          <Card>
            <CardContent className="pt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">Priority ranking weights</strong>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(RANK_PRESETS).map(([key, item]) => (
                    <Button
                      key={key}
                      size="sm"
                      variant={preset === key ? "default" : "outline"}
                      onClick={() => applyPreset(key)}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {([
                  ["autoFuel", "Auto fuel"],
                  ["teleopFuel", "Teleop fuel"],
                  ["climb", "Climb level & %"],
                  ["opr", "OPR"],
                  ["defense", "Defense"],
                  ["reliability", "Dead / Tipped penalty"],
                  ["pitBonus", "Pit capabilities"],
                ] as const).map(([key, label]) => (
                  <label key={key} className="block space-y-1 text-xs">
                    <span className="flex justify-between">
                      <span>{label}</span>
                      <b>{weights[key].toFixed(1)}×</b>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={weights[key]}
                      className="w-full accent-primary"
                      onChange={(e) => updateWeight(key, Number(e.target.value))}
                    />
                  </label>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {filtersOpen && (
          <Card>
            <CardContent className="pt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block space-y-1">
                  Min matches scouted
                  <select
                    className="field"
                    value={minMatches}
                    onChange={(e) => setMinMatches(Number(e.target.value))}
                  >
                    <option value={0}>Any (including 0)</option>
                    <option value={1}>1+ match</option>
                    <option value={2}>2+ matches</option>
                    <option value={3}>3+ matches</option>
                    <option value={5}>5+ matches</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  Min avg/max climb level
                  <select
                    className="field"
                    value={minClimb}
                    onChange={(e) => setMinClimb(Number(e.target.value))}
                  >
                    <option value={0}>Any</option>
                    <option value={1}>L1+</option>
                    <option value={2}>L2+</option>
                    <option value={3}>L3</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  Max dead %
                  <select
                    className="field"
                    value={maxDeadRate}
                    onChange={(e) => setMaxDeadRate(e.target.value === "" ? "" : Number(e.target.value))}
                  >
                    <option value="">Any</option>
                    <option value={0}>0% (never dead)</option>
                    <option value={15}>≤ 15%</option>
                    <option value={30}>≤ 30%</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  Scout name
                  <Input
                    placeholder="Filter by scout…"
                    value={scout}
                    onChange={(e) => setScout(e.target.value)}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                {([
                  ["trench", "Under trench"],
                  ["bump", "Over bump"],
                  ["sotm", "Shoot on move"],
                  ["pass", "Pass fuel"],
                  ["hasPit", "Has pit report"],
                  ["hasSubj", "Has subjective"],
                ] as const).map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant={pitFilters[key] ? "default" : "outline"}
                    onClick={() => setPitFilters((curr) => ({ ...curr, [key]: !curr[key] }))}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              <div className="border-t border-border pt-3 space-y-2">
                <strong className="block text-xs uppercase tracking-wider text-muted-foreground">
                  Filter any report field (objective, subjective, pit)
                </strong>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-[210px] flex-1 space-y-1">
                    Field
                    <select
                      className="field"
                      value={draftRule.fieldKey}
                      onChange={(e) => setDraftRule((curr) => ({ ...curr, fieldKey: e.target.value }))}
                    >
                      <option value="">Any field</option>
                      <optgroup label="Objective">
                        {ALL_SCOUT_FIELDS.filter((f) => f.mode === "objective").map((f) => (
                          <option key={`obj-${f.key}`} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Subjective">
                        {ALL_SCOUT_FIELDS.filter((f) => f.mode === "subjective").map((f) => (
                          <option key={`sub-${f.key}`} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Pit scouting">
                        {ALL_SCOUT_FIELDS.filter((f) => f.mode === "pit").map((f) => (
                          <option key={`pit-${f.key}`} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                  <label className="w-32 space-y-1">
                    Rule
                    <select
                      className="field"
                      value={draftRule.op}
                      onChange={(e) =>
                        setDraftRule((curr) => ({ ...curr, op: e.target.value as FieldFilterRule["op"] }))
                      }
                    >
                      <option value="contains">Contains</option>
                      <option value="gte">&gt;= number</option>
                      <option value="lte">&lt;= number</option>
                      <option value="yes">Is Yes</option>
                    </select>
                  </label>
                  {draftRule.op !== "yes" && (
                    <label className="min-w-[160px] flex-1 space-y-1">
                      Value
                      <Input
                        placeholder="Text or number…"
                        value={draftRule.value}
                        onChange={(e) => setDraftRule((curr) => ({ ...curr, value: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addFieldRule();
                          }
                        }}
                      />
                    </label>
                  )}
                  <Button type="button" variant="outline" onClick={addFieldRule}>
                    <Plus size={15} />
                    Add rule
                  </Button>
                </div>

                {fieldRules.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {fieldRules.map((rule, idx) => (
                      <span key={idx} className="pill gap-1.5">
                        {rule.fieldKey ? formatFieldLabel(rule.fieldKey) : "Any field"}{" "}
                        {rule.op === "yes" ? "= Yes" : `${rule.op} "${rule.value}"`}
                        <button
                          type="button"
                          aria-label="Remove rule"
                          onClick={() => setFieldRules((curr) => curr.filter((_, i) => i !== idx))}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="metrics-grid">
        <Metric
          label="Teams matching"
          value={`${filteredTeams.length} / ${allTeamStats.length}`}
          hint={`${allTeamStats.filter((t) => t.matches === 0).length} with 0 obj matches`}
        />
        <Metric
          label="Average fuel"
          value={number(average("total"))}
          hint="Filtered teams with matches"
        />
        <Metric label="Climb success" value={`${average("climbRate").toFixed(0)}%`} />
        <Metric label="Defense rating" value={number(average("defense"))} hint="0–4 scale" />
      </div>

      {!!overlaps.size && (
        <div className="notice">
          {overlaps.size} team/match pairs have multiple observers. Averages blend observers first per match.
        </div>
      )}

      {view === "teams" && (
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Team ranking</CardTitle>
            <span className="text-xs text-muted-foreground">Tap any team for full data card</span>
          </CardHeader>
          <CardContent>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {isLead && <th>Pick</th>}
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("team")}>
                      Team{sortIndicator("team")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("score")}>
                      Score{sortIndicator("score")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("tbaRank")}>
                      Rank{sortIndicator("tbaRank")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("localOpr")}>
                      OPR{sortIndicator("localOpr")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("matches")}>
                      Matches{sortIndicator("matches")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("auto")}>
                      Auto{sortIndicator("auto")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("teleop")}>
                      Teleop{sortIndicator("teleop")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("total")}>
                      Fuel (L3){sortIndicator("total")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("climb")}>
                      Climb{sortIndicator("climb")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("defense")}>
                      Def{sortIndicator("defense")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("deadRate")}>
                      Dead{sortIndicator("deadRate")}
                    </th>
                    <th>Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTeams.map((row) => {
                    const flag = isLead ? teamFlags[row.team] : undefined;
                    const score = scoreTeam(row, weights);
                    return (
                      <tr key={row.team} className={flag === "out" ? "opacity-50" : undefined}>
                        {isLead && (
                          <td>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Star Team ${row.team}`}
                                className={flag === "star" ? "text-amber-300" : "text-muted-foreground"}
                                onClick={() => void toggleTeamFlag(row.team, "star")}
                              >
                                <Star size={14} fill={flag === "star" ? "currentColor" : "none"} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Rule out Team ${row.team}`}
                                className={flag === "out" ? "text-rose-400" : "text-muted-foreground"}
                                onClick={() => void toggleTeamFlag(row.team, "out")}
                              >
                                <Ban size={14} />
                              </button>
                            </div>
                          </td>
                        )}
                        <td>
                          <button
                            className="text-left"
                            onClick={() => setDossierTeam(row.team)}
                          >
                            <b className="text-primary">{row.team}</b>
                            <span className="block text-[11px] text-muted-foreground max-w-[140px] truncate">
                              {row.name}
                            </span>
                          </button>
                        </td>
                        <td>
                          <b>{score.toFixed(1)}</b>
                        </td>
                        <td>{row.tbaRank !== null ? `#${row.tbaRank}` : "—"}</td>
                        <td>
                          {row.localOpr !== null
                            ? row.localOpr.toFixed(1)
                            : row.tbaOpr !== null
                              ? row.tbaOpr.toFixed(1)
                              : "—"}
                        </td>
                        <td>{row.matches}</td>
                        <td>{row.matches ? number(row.auto) : "—"}</td>
                        <td>{row.matches ? number(row.teleop) : "—"}</td>
                        <td>
                          <b>{row.matches ? number(row.total) : "—"}</b>
                          {row.matches > 0 && (
                            <span className="text-xs text-muted-foreground">
                              {" "}
                              ({number(row.last3Total)})
                            </span>
                          )}
                        </td>
                        <td>
                          {row.matches
                            ? `L${row.climb.toFixed(1)} · ${row.climbRate.toFixed(0)}%`
                            : row.pitClimb || "—"}
                        </td>
                        <td>{row.matches ? number(row.defense) : "—"}</td>
                        <td>{row.matches ? `${row.deadRate.toFixed(0)}%` : "—"}</td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {row.underTrench && <span className="pill">Trench</span>}
                            {(row.pitShootOnMove || row.sotmRate >= 50) && <span className="pill">SOTM</span>}
                            {row.pitPassFuel && <span className="pill">Pass</span>}
                            {row.pit > 0 && <span className="pill">Pit</span>}
                            {row.subjective > 0 && <span className="pill">Subj {row.subjective}</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!filteredTeams.length && <p className="empty">No teams match these filters.</p>}
          </CardContent>
        </Card>
      )}

      {view === "matchup" && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>6-team matchup brief</CardTitle>
            <select
              className="field max-w-xs"
              value={matchupObj?.id ?? ""}
              onChange={(e) => setMatchupId(e.target.value)}
            >
              {session.schedule.map((item) => (
                <option key={item.id} value={item.id}>
                  {matchLabel(item)}
                </option>
              ))}
            </select>
          </CardHeader>
          <CardContent className="space-y-4">
            {matchupObj ? (
              <div className="grid gap-4 lg:grid-cols-2">
                {([
                  { label: "Red alliance", teams: matchupObj.redTeams ?? matchupObj.teams.slice(0, 3), cls: "border-rose-500/40" },
                  { label: "Blue alliance", teams: matchupObj.blueTeams ?? matchupObj.teams.slice(3, 6), cls: "border-sky-500/40" },
                ] as const).map((side) => (
                  <div key={side.label} className="space-y-2">
                    <h3 className={side.label.startsWith("Red") ? "red-team" : "blue-team"}>{side.label}</h3>
                    {side.teams.map((teamNum) => {
                      const info = statsByTeam.get(teamNum);
                      return (
                        <button
                          key={teamNum}
                          type="button"
                          onClick={() => setDossierTeam(teamNum)}
                          className={`report w-full text-left space-y-1.5 border ${side.cls} hover:bg-secondary/60`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong>
                              Team {teamNum}
                              {info?.name && info.name !== `Team ${teamNum}` ? ` · ${info.name}` : ""}
                              {teamNum === session.homeTeam ? " (Us)" : ""}
                            </strong>
                            <span className="text-xs text-muted-foreground">
                              {info?.tbaRank !== null && info?.tbaRank !== undefined ? `#${info.tbaRank} · ` : ""}
                              OPR {info?.localOpr?.toFixed(1) ?? info?.tbaOpr?.toFixed(1) ?? "—"}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-xs">
                            <span className="pill">
                              Fuel {info?.matches ? info.total.toFixed(1) : "—"} (Auto {info?.matches ? info.auto.toFixed(1) : "—"})
                            </span>
                            <span className="pill">
                              Climb {info?.matches ? `L${info.climb.toFixed(1)} (${info.climbRate.toFixed(0)}%)` : info?.pitClimb || "—"}
                            </span>
                            {info && info.deadRate > 0 && (
                              <span className="pill text-rose-300 border-rose-500/50">
                                Dead {info.deadRate.toFixed(0)}%
                              </span>
                            )}
                            {info?.underTrench && <span className="pill">Trench</span>}
                            {info?.pitAutoCount ? <span className="pill">{info.pitAutoCount} autos</span> : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty">Load a match schedule to view matchup briefs.</p>
            )}
          </CardContent>
        </Card>
      )}

      {view === "charts" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                {chart === "bubble"
                  ? "Fuel vs. climb consistency"
                  : singleSelectedTeam
                    ? `Team ${singleSelectedTeam.team} fuel over matches`
                    : "Top 20 filtered teams by fuel"}
              </CardTitle>
              <div className="segmented" aria-label="Chart type">
                <button aria-pressed={chart === "fuel"} onClick={() => setChart("fuel")}>
                  {singleSelectedTeam ? "Fuel trend" : "Fuel by team"}
                </button>
                <button aria-pressed={chart === "bubble"} onClick={() => setChart("bubble")}>
                  Fuel vs climb
                </button>
              </div>
            </CardHeader>
            <CardContent>
              {chartTeams.length ? (
                <div className="chart-height">
                  <ResponsiveContainer width="100%" height="100%">
                    {chart === "bubble" ? (
                      <ScatterChart margin={{ right: 20, bottom: 20 }}>
                        <CartesianGrid stroke="#2a3544" />
                        <XAxis type="number" dataKey="total" name="Average fuel" />
                        <YAxis type="number" dataKey="climbRate" name="Climb success" unit="%" domain={[0, 100]} />
                        <ZAxis dataKey="reports" name="Reports" range={[60, 400]} />
                        <Tooltip
                          cursor={{ strokeDasharray: "3 3" }}
                          content={({ active, payload }) => {
                            const row = payload?.[0]?.payload;
                            return active && row ? (
                              <div className="chart-tooltip">
                                <strong>Team {row.team}</strong>
                                <p>Average fuel: {number(row.total)}</p>
                                <p>Climb success: {row.climbRate.toFixed(0)}%</p>
                                <p>{row.reports} reports</p>
                              </div>
                            ) : null;
                          }}
                        />
                        <Scatter name="Teams" data={chartTeams} fill="#fb7185" />
                      </ScatterChart>
                    ) : singleSelectedTeam ? (
                      <LineChart data={trend}>
                        <CartesianGrid stroke="#2a3544" vertical={false} />
                        <XAxis dataKey="observation" />
                        <YAxis />
                        <Tooltip contentStyle={tooltip} />
                        <Legend />
                        <Line dataKey="auto" name="Auto fuel" stroke="#38bdf8" strokeWidth={2} />
                        <Line dataKey="teleop" name="Teleop fuel" stroke="#fb7185" strokeWidth={2} />
                      </LineChart>
                    ) : (
                      <BarChart data={barChartTeams}>
                        <CartesianGrid stroke="#2a3544" vertical={false} />
                        <XAxis dataKey="team" />
                        <YAxis />
                        <Tooltip contentStyle={tooltip} />
                        <Legend />
                        <Bar dataKey="auto" name="Auto fuel" stackId="fuel" fill="#38bdf8" radius={[0, 0, 4, 4]} />
                        <Bar dataKey="teleop" name="Teleop fuel" stackId="fuel" fill="#fb7185" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="empty">No objective reports match the current filters.</p>
              )}
            </CardContent>
          </Card>

          {!!singleTeamObjective.length && (
            <Card>
              <CardHeader>
                <CardTitle>Fuel distribution · Team {singleSelectedTeam?.team}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="chart-height">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={distribution}>
                      <CartesianGrid stroke="#2a3544" vertical={false} />
                      <XAxis dataKey="fuel" />
                      <YAxis allowDecimals={false} />
                      <Tooltip contentStyle={tooltip} />
                      <Bar dataKey="reports" name="Reports" fill="#fb7185" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {view === "reports" && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>Individual reports ({reportList.length})</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="field w-auto"
                value={reportMode}
                onChange={(e) => setReportMode(e.target.value as "all" | Mode)}
              >
                <option value="all">All modes</option>
                <option value="objective">Objective</option>
                <option value="subjective">Subjective</option>
                <option value="pit">Pit</option>
              </select>
              <select
                className="field w-auto"
                value={reportSort}
                onChange={(e) => setReportSort(e.target.value)}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="team">Team number</option>
                <option value="fuel">Most fuel</option>
              </select>
              <Button variant="ghost" onClick={() => setJson(!json)}>
                {json ? "Readable view" : "View JSON"}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {actionError && (
              <p role="alert" className="notice text-amber-300 mb-4">
                {actionError}
              </p>
            )}
            {json ? (
              <pre className="json-view">{JSON.stringify(reportList, null, 2)}</pre>
            ) : (
              <div className="space-y-3">
                {reportList.map((report) => {
                  const canDelete = isLead || session.outbox.includes(report.id);
                  const pendingOnly = session.outbox.includes(report.id);
                  return (
                    <details key={report.id} className="report">
                      <summary>
                        <b>Team {report.team}</b>
                        <span>
                          {" "}
                          · {report.mode} · {report.scoutName}
                        </span>
                        <small>
                          {report.matchId ?? "Pit interview"} ·{" "}
                          {report.submittedAt ? new Date(report.submittedAt).toLocaleString() : "Unknown time"}
                        </small>
                      </summary>
                      <div className="flex flex-wrap gap-2 my-3">
                        <span className="pill">{report.eventKey ?? "demo"}</span>
                        <span className="pill">{pendingOnly ? "Pending upload" : "Synced"}</span>
                        {overlaps.has(overlapKey(report)) && (
                          <span className="pill text-amber-300">Overlapping coverage</span>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => setDossierTeam(report.team)}>
                          Open team card
                        </Button>
                      </div>
                      <dl className="report-values">
                        {Object.entries(report.values)
                          .filter(([, value]) => String(value ?? "").trim() !== "")
                          .map(([key, value]) => (
                            <div key={key}>
                              <dt>{formatFieldLabel(key)}</dt>
                              <dd>{String(value)}</dd>
                            </div>
                          ))}
                      </dl>
                      {canDelete && (
                        <div className="flex flex-wrap gap-2 mt-4">
                          {isLead && (
                            <Button
                              variant="outline"
                              disabled={saving || !!deletingId}
                              onClick={() => void startEdit(report)}
                            >
                              <Pencil size={15} />
                              Edit report
                            </Button>
                          )}
                          <Button
                            variant={remove === report.id ? "destructive" : "outline"}
                            disabled={saving || deletingId === report.id || (!pendingOnly && !online)}
                            onClick={() => {
                              if (remove === report.id) {
                                void handleDelete(report);
                              } else {
                                setActionError("");
                                setRemove(report.id);
                              }
                            }}
                          >
                            <Trash2 size={15} />
                            {deletingId === report.id
                              ? "Deleting…"
                              : !pendingOnly && !online
                                ? "Connect to delete"
                                : remove === report.id
                                  ? "Confirm delete"
                                  : pendingOnly && !isLead
                                    ? "Discard pending report"
                                    : "Delete report"}
                          </Button>
                        </div>
                      )}
                    </details>
                  );
                })}
              </div>
            )}
            {!reportList.length && <p className="empty">No reports match these filters.</p>}
          </CardContent>
        </Card>
      )}

      {activeDossier && (
        <TeamDossierCard
          team={activeDossier}
          session={session}
          flag={isLead ? teamFlags[activeDossier.team] : undefined}
          score={scoreTeam(activeDossier, weights)}
          isLead={isLead}
          searchQuery={search}
          hasPrev={dossierIndex > 0}
          hasNext={dossierIndex >= 0 && dossierIndex < filteredTeams.length - 1}
          onPrev={() => dossierIndex > 0 && setDossierTeam(filteredTeams[dossierIndex - 1].team)}
          onNext={() =>
            dossierIndex >= 0 &&
            dossierIndex < filteredTeams.length - 1 &&
            setDossierTeam(filteredTeams[dossierIndex + 1].team)
          }
          onToggleFlag={isLead ? (teamNumber, next) => void toggleTeamFlag(teamNumber, next) : undefined}
          onEditReport={isLead ? (report) => void startEdit(report) : undefined}
          onClose={() => setDossierTeam(null)}
        />
      )}
    </div>
  );
}
