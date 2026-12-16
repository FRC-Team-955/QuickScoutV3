import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Ban,
  CheckCircle2,
  Columns3,
  Pencil,
  Plus,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Metric from "@/components/Metric";
import TeamDossierCard from "@/components/TeamDossierCard";
import {
  ALL_SCOUT_FIELDS,
  compareTeams,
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
  type SortField,
} from "@/lib/analytics";
import { deleteReportFromServer } from "@/lib/sync";
import { matchLabel, played } from "@/lib/tba";
import { download, reportCsv, teamSummaryCsv } from "@/lib/transfer";
import {
  formatPersonName,
  type AnalyticsWorkspace,
  type EventPicklist,
  type Mode,
  type Report,
  type Session,
} from "@/lib/model";
import type { ChangeSession } from "@/lib/use-session";

const tooltip = { background: "#17212d", border: "1px solid #334155", borderRadius: 12, color: "#f1f5f9" };
const number = (value: number) => value.toFixed(1);

type ViewTab = "teams" | "matchup" | "charts" | "reports";
type OptionalCol =
  | "customRating"
  | "tbaRank"
  | "opr"
  | "auto"
  | "teleop"
  | "climbLevel"
  | "consistency"
  | "stdDev"
  | "defense"
  | "tags";

const OPTIONAL_COLUMNS: { key: OptionalCol; label: string; sort?: SortField }[] = [
  { key: "customRating", label: "Custom rating", sort: "score" },
  { key: "tbaRank", label: "TBA Rank", sort: "tbaRank" },
  { key: "opr", label: "OPR", sort: "opr" },
  { key: "auto", label: "Auto", sort: "auto" },
  { key: "teleop", label: "Teleop", sort: "teleop" },
  { key: "climbLevel", label: "Climb lvl", sort: "climb" },
  { key: "consistency", label: "Consistency", sort: "consistency" },
  { key: "stdDev", label: "Std dev (±σ)", sort: "fuelStdDev" },
  { key: "defense", label: "Defense", sort: "defense" },
  { key: "tags", label: "Tags" },
];

const SORT_LABELS: Record<SortField, string> = {
  total: "Average fuel",
  last3Total: "Last 3 matches fuel",
  consistency: "Consistency %",
  fuelStdDev: "Fuel std dev (±σ)",
  climbRate: "Climb %",
  climb: "Avg climb level",
  deadRate: "Dead %",
  tippedRate: "Tipped %",
  matches: "Matches scouted",
  opr: "OPR (Local or TBA)",
  localOpr: "Local OPR",
  tbaOpr: "TBA OPR",
  tbaRank: "TBA rank",
  auto: "Auto fuel",
  teleop: "Teleop fuel",
  totalMax: "Peak match fuel",
  autoClimbRate: "Auto climb %",
  defense: "Defense rating",
  sotmRate: "Shoot on move %",
  score: "Custom rating",
  pickOrder: "Shortlist order",
  pitHopper: "Pit hopper size",
  pitBps: "Pit BPS",
  pitAutoCount: "Pit auto count",
  subjective: "Subjective count",
  team: "Team number",
};

const EMPTY_PICKLIST: EventPicklist = { starred: [], out: [], picked: [] };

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
  const savedWs = session.analyticsWorkspace;
  const parsedInitial = Number(initialTeam);

  const defaultMatchupId = useMemo(() => {
    const nextHome = session.schedule.find((m) => m.teams.includes(session.homeTeam) && !played(m));
    const nextAny = session.schedule.find((m) => !played(m));
    return nextHome?.id ?? nextAny?.id ?? session.schedule[0]?.id ?? "";
  }, [session.schedule, session.homeTeam]);

  const [view, setView] = useState<ViewTab>(savedWs?.view ?? "teams");
  const [reportMode, setReportMode] = useState<"all" | Mode>(savedWs?.reportMode ?? "all");
  const [chart, setChart] = useState<"fuel" | "consistency" | "bubble">(savedWs?.chart ?? "fuel");
  const [search, setSearch] = useState(savedWs?.search ?? "");
  const [scout, setScout] = useState(savedWs?.scout ?? "");
  const [eventKey, setEventKey] = useState(savedWs?.eventKey ?? session.eventKey);
  const [reportSort, setReportSort] = useState(savedWs?.reportSort ?? "newest");
  const [sortBy, setSortBy] = useState<SortField>((savedWs?.sortBy as SortField) ?? "total");
  const [sortAsc, setSortAsc] = useState(savedWs?.sortAsc ?? false);
  const [customRating, setCustomRating] = useState(savedWs?.customRating ?? false);
  const [preset, setPreset] = useState(savedWs?.preset ?? "balanced");
  const [weights, setWeights] = useState<RankWeights>(() => ({
    ...RANK_PRESETS.balanced.weights,
    ...savedWs?.weights,
  }));
  const [extraColumns, setExtraColumns] = useState<OptionalCol[]>(
    (savedWs?.extraColumns as OptionalCol[]) ?? [],
  );
  const [showRuledOut, setShowRuledOut] = useState(savedWs?.showRuledOut ?? false);
  const [hidePicked, setHidePicked] = useState(savedWs?.hidePicked ?? true);
  const [onlyStarred, setOnlyStarred] = useState(savedWs?.onlyStarred ?? false);
  const [minMatches, setMinMatches] = useState(savedWs?.minMatches ?? 0);
  const [maxDeadRate, setMaxDeadRate] = useState<number | "">(savedWs?.maxDeadRate ?? "");
  const [minClimb, setMinClimb] = useState(savedWs?.minClimb ?? 0);
  const [minConsistency, setMinConsistency] = useState(savedWs?.minConsistency ?? 0);
  const [pitFilters, setPitFilters] = useState(
    savedWs?.pitFilters ?? {
      trench: false,
      bump: false,
      sotm: false,
      pass: false,
      hasPit: false,
      hasSubj: false,
    },
  );
  const [fieldRules, setFieldRules] = useState<FieldFilterRule[]>(savedWs?.fieldRules ?? []);
  const [matchupId, setMatchupId] = useState(savedWs?.matchupId || defaultMatchupId);

  const [json, setJson] = useState(false);
  const [remove, setRemove] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [actionError, setActionError] = useState("");
  const [dossierTeam, setDossierTeam] = useState<number | null>(
    Number.isInteger(parsedInitial) && parsedInitial > 0 ? parsedInitial : null,
  );
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [draftRule, setDraftRule] = useState<FieldFilterRule>({
    fieldKey: "notes",
    op: "contains",
    value: "",
  });

  const currentWorkspace: AnalyticsWorkspace = useMemo(
    () => ({
      view,
      reportMode,
      chart,
      search,
      scout,
      eventKey,
      reportSort,
      sortBy,
      sortAsc,
      customRating,
      preset,
      weights,
      extraColumns,
      showRuledOut,
      hidePicked,
      onlyStarred,
      minMatches,
      maxDeadRate,
      minClimb,
      minConsistency,
      pitFilters,
      fieldRules,
      matchupId,
    }),
    [
      view,
      reportMode,
      chart,
      search,
      scout,
      eventKey,
      reportSort,
      sortBy,
      sortAsc,
      customRating,
      preset,
      weights,
      extraColumns,
      showRuledOut,
      hidePicked,
      onlyStarred,
      minMatches,
      maxDeadRate,
      minClimb,
      minConsistency,
      pitFilters,
      fieldRules,
      matchupId,
    ],
  );

  // Persist workspace to IndexedDB (debounced on edits + flushed on unmount).
  const workspaceRef = useRef(currentWorkspace);
  workspaceRef.current = currentWorkspace;
  const serializedWs = JSON.stringify(currentWorkspace);
  const lastSavedWsRef = useRef(JSON.stringify(savedWs ?? null));
  const changeRef = useRef(change);
  changeRef.current = change;

  useEffect(() => {
    if (serializedWs === lastSavedWsRef.current) return;
    const timer = setTimeout(() => {
      lastSavedWsRef.current = serializedWs;
      void changeRef.current((current) => ({
        ...current,
        analyticsWorkspace: workspaceRef.current,
      }));
    }, 250);
    return () => clearTimeout(timer);
  }, [serializedWs]);

  useEffect(() => {
    return () => {
      const finalSerialized = JSON.stringify(workspaceRef.current);
      if (finalSerialized !== lastSavedWsRef.current) {
        lastSavedWsRef.current = finalSerialized;
        void changeRef.current((current) => ({
          ...current,
          analyticsWorkspace: workspaceRef.current,
        }));
      }
    };
  }, []);

  const online = network;
  const picklistEventKey = eventKey === "all" ? session.eventKey : eventKey;
  const picklist: EventPicklist = session.picklistByEvent?.[picklistEventKey] ?? EMPTY_PICKLIST;

  const activeEventData = eventKey === "all" ? session.events[session.eventKey] : session.events[eventKey];
  const activeSchedule = eventKey === "all" ? session.schedule : (activeEventData?.matches ?? []);

  async function updatePicklist(updater: (current: EventPicklist) => EventPicklist) {
    if (!isLead) return;
    await change((current) => {
      const existing = current.picklistByEvent?.[picklistEventKey] ?? EMPTY_PICKLIST;
      return {
        ...current,
        picklistByEvent: {
          ...current.picklistByEvent,
          [picklistEventKey]: updater(existing),
        },
      };
    });
  }

  function toggleStar(teamNumber: number) {
    void updatePicklist((curr) => {
      const exists = curr.starred.includes(teamNumber);
      return {
        ...curr,
        starred: exists
          ? curr.starred.filter((t) => t !== teamNumber)
          : [...curr.starred, teamNumber],
        out: exists ? curr.out : curr.out.filter((t) => t !== teamNumber),
      };
    });
  }

  function moveStar(teamNumber: number, delta: -1 | 1) {
    void updatePicklist((curr) => {
      const idx = curr.starred.indexOf(teamNumber);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= curr.starred.length) return curr;
      const next = [...curr.starred];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...curr, starred: next };
    });
  }

  function togglePicked(teamNumber: number) {
    void updatePicklist((curr) => ({
      ...curr,
      picked: curr.picked.includes(teamNumber)
        ? curr.picked.filter((t) => t !== teamNumber)
        : [...curr.picked, teamNumber],
    }));
  }

  function toggleOut(teamNumber: number) {
    void updatePicklist((curr) => {
      const exists = curr.out.includes(teamNumber);
      return {
        ...curr,
        out: exists ? curr.out.filter((t) => t !== teamNumber) : [...curr.out, teamNumber],
        starred: exists ? curr.starred : curr.starred.filter((t) => t !== teamNumber),
      };
    });
  }

  function toggleExtraCol(col: OptionalCol) {
    setExtraColumns((curr) =>
      curr.includes(col) ? curr.filter((item) => item !== col) : [...curr, col],
    );
  }

  const visibleCols = new Set<OptionalCol>(
    customRating ? [...extraColumns, "customRating"] : extraColumns,
  );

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
      eventReports(session.reports, eventKey).filter((report) => {
        const needle = scout.trim().toLowerCase();
        if (!needle) return true;
        return (
          formatPersonName(report.scoutName).toLowerCase().includes(needle) ||
          report.scoutName.toLowerCase().includes(needle)
        );
      }),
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
    (minConsistency > 0 ? 1 : 0) +
    Object.values(pitFilters).filter(Boolean).length +
    fieldRules.length +
    (scout.trim() ? 1 : 0);

  const filteredTeams = useMemo(() => {
    const filtered = allTeamStats.filter((row) => {
      if (isLead) {
        if (!showRuledOut && picklist.out.includes(row.team)) return false;
        if (hidePicked && picklist.picked.includes(row.team)) return false;
        if (onlyStarred && !picklist.starred.includes(row.team)) return false;
      }
      if (searchTerms.numbers.length && !searchTerms.numbers.includes(String(row.team))) return false;
      if (searchTerms.text && !row.searchText.includes(searchTerms.text)) return false;
      if (row.matches < minMatches) return false;
      if (maxDeadRate !== "" && row.matches > 0 && row.deadRate > maxDeadRate) return false;
      if (minClimb > 0 && row.climb < minClimb && row.maxClimb < minClimb) return false;
      if (minConsistency > 0 && (row.consistency === null || row.consistency < minConsistency)) return false;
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

    return filtered.sort((a, b) =>
      compareTeams(a, b, sortBy, sortAsc, weights, isLead ? picklist.starred : []),
    );
  }, [
    allTeamStats,
    isLead,
    picklist,
    showRuledOut,
    hidePicked,
    onlyStarred,
    searchTerms,
    minMatches,
    maxDeadRate,
    minClimb,
    minConsistency,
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
          formatPersonName(report.scoutName),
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
  const consistencyChartTeams = filteredTeams.filter((row) => row.consistency !== null);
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

  const average = (key: "total" | "climbRate") =>
    chartTeams.length ? chartTeams.reduce((sum, item) => sum + item[key], 0) / chartTeams.length : 0;
  const avgConsistency = consistencyChartTeams.length
    ? consistencyChartTeams.reduce((sum, item) => sum + (item.consistency ?? 0), 0) / consistencyChartTeams.length
    : null;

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
      setSortAsc(
        field === "team" ||
          field === "tbaRank" ||
          field === "deadRate" ||
          field === "tippedRate" ||
          field === "fuelStdDev" ||
          field === "pickOrder",
      );
    }
  }

  function applyPreset(key: string) {
    setPreset(key);
    if (RANK_PRESETS[key]) {
      setWeights(RANK_PRESETS[key].weights);
      setCustomRating(true);
      setSortBy("score");
      setSortAsc(false);
    }
  }

  function updateWeight(key: keyof RankWeights, val: number) {
    setPreset("custom");
    setWeights((curr) => ({ ...curr, [key]: val }));
    setCustomRating(true);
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
    setMinConsistency(0);
    setPitFilters({ trench: false, bump: false, sotm: false, pass: false, hasPit: false, hasSubj: false });
    setFieldRules([]);
    setOnlyStarred(false);
  }

  const sortIndicator = (field: SortField) =>
    sortBy === field ? (sortAsc ? " ↑" : " ↓") : "";

  return (
    <div className="space-y-5">
      <div className="page-heading">
        <h2>Scouting analytics</h2>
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
                onChange={(event) => {
                  const next = event.target.value as SortField;
                  setSortBy(next);
                  setSortAsc(
                    next === "team" ||
                      next === "tbaRank" ||
                      next === "deadRate" ||
                      next === "tippedRate" ||
                      next === "fuelStdDev" ||
                      next === "pickOrder",
                  );
                }}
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
            variant={columnsOpen || extraColumns.length > 0 ? "secondary" : "outline"}
            onClick={() => setColumnsOpen((open) => !open)}
          >
            <Columns3 size={14} />
            Columns{extraColumns.length > 0 ? ` (+${extraColumns.length})` : ""}
          </Button>
          <Button
            size="sm"
            variant={weightsOpen || customRating ? "secondary" : "outline"}
            onClick={() => setWeightsOpen((open) => !open)}
          >
            <SlidersHorizontal size={14} />
            Custom rating{customRating ? `: ${preset === "custom" ? "Custom" : RANK_PRESETS[preset].label}` : ""}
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
                onClick={() => {
                  const next = !onlyStarred;
                  setOnlyStarred(next);
                  if (next) {
                    setSortBy("pickOrder");
                    setSortAsc(true);
                  } else if (sortBy === "pickOrder") {
                    setSortBy("total");
                    setSortAsc(false);
                  }
                }}
              >
                <Star size={14} />
                Shortlist ({picklist.starred.length})
              </Button>
              <Button
                size="sm"
                variant={hidePicked ? "outline" : "secondary"}
                onClick={() => setHidePicked((prev) => !prev)}
              >
                <CheckCircle2 size={14} />
                {hidePicked ? `Hide picked (${picklist.picked.length})` : `Showing picked (${picklist.picked.length})`}
              </Button>
              <Button
                size="sm"
                variant={showRuledOut ? "secondary" : "outline"}
                onClick={() => setShowRuledOut((prev) => !prev)}
              >
                <Ban size={14} />
                {showRuledOut ? `Showing DNP (${picklist.out.length})` : `Hide DNP (${picklist.out.length})`}
              </Button>
            </>
          )}
          {(activeFilterCount > 0 || search || (isLead && onlyStarred)) && (
            <Button size="sm" variant="ghost" onClick={clearAllFilters}>
              Clear filters
            </Button>
          )}
        </div>

        {columnsOpen && (
          <Card>
            <CardContent className="pt-4">
              <div className="flex flex-wrap gap-2">
                {OPTIONAL_COLUMNS.map((col) => {
                  const active = visibleCols.has(col.key);
                  return (
                    <Button
                      key={col.key}
                      size="sm"
                      variant={active ? "default" : "outline"}
                      onClick={() => {
                        if (col.key === "customRating" && customRating && !extraColumns.includes("customRating")) {
                          setCustomRating(false);
                        } else {
                          toggleExtraCol(col.key);
                        }
                      }}
                    >
                      {col.label}
                    </Button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {weightsOpen && (
          <Card>
            <CardContent className="pt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <strong className="text-sm">Custom rating (optional, evidence-weighted)</strong>
                  <Button
                    size="sm"
                    variant={customRating ? "default" : "outline"}
                    onClick={() => {
                      const next = !customRating;
                      setCustomRating(next);
                      if (next) {
                        setSortBy("score");
                        setSortAsc(false);
                      } else if (sortBy === "score") {
                        setSortBy("total");
                        setSortAsc(false);
                      }
                    }}
                  >
                    {customRating ? "Enabled" : "Enable custom rating"}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(RANK_PRESETS).map(([key, item]) => (
                    <Button
                      key={key}
                      size="sm"
                      variant={customRating && preset === key ? "default" : "outline"}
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
                  ["consistency", "Consistency"],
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
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
                  Min consistency
                  <select
                    className="field"
                    value={minConsistency}
                    onChange={(e) => setMinConsistency(Number(e.target.value))}
                  >
                    <option value={0}>Any</option>
                    <option value={50}>50%+</option>
                    <option value={70}>70%+</option>
                    <option value={85}>85%+</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  Min climb level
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
                  Filter any report field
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
        <Metric label="Teams matching" value={`${filteredTeams.length} / ${allTeamStats.length}`} />
        <Metric label="Average fuel" value={number(average("total"))} />
        <Metric
          label="Consistency"
          value={avgConsistency !== null ? `${avgConsistency.toFixed(0)}%` : "—"}
        />
        <Metric label="Climb success" value={`${average("climbRate").toFixed(0)}%`} />
      </div>

      {view === "teams" && (
        <Card>
          <CardHeader>
            <CardTitle>Team ranking</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {isLead && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("pickOrder")}>
                        Pick{sortIndicator("pickOrder")}
                      </th>
                    )}
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("team")}>
                      Team{sortIndicator("team")}
                    </th>
                    {visibleCols.has("customRating") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("score")}>
                        Custom rating{sortIndicator("score")}
                      </th>
                    )}
                    {visibleCols.has("tbaRank") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("tbaRank")}>
                        Rank{sortIndicator("tbaRank")}
                      </th>
                    )}
                    {visibleCols.has("opr") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("opr")}>
                        OPR{sortIndicator("opr")}
                      </th>
                    )}
                    {visibleCols.has("auto") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("auto")}>
                        Auto{sortIndicator("auto")}
                      </th>
                    )}
                    {visibleCols.has("teleop") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("teleop")}>
                        Teleop{sortIndicator("teleop")}
                      </th>
                    )}
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("total")}>
                      Avg fuel{sortIndicator("total")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("last3Total")}>
                      Last 3{sortIndicator("last3Total")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("climbRate")}>
                      Climb %{sortIndicator("climbRate")}
                    </th>
                    {visibleCols.has("climbLevel") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("climb")}>
                        Climb lvl{sortIndicator("climb")}
                      </th>
                    )}
                    {visibleCols.has("consistency") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("consistency")}>
                        Consistency{sortIndicator("consistency")}
                      </th>
                    )}
                    {visibleCols.has("stdDev") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("fuelStdDev")}>
                        ±σ{sortIndicator("fuelStdDev")}
                      </th>
                    )}
                    {visibleCols.has("defense") && (
                      <th className="cursor-pointer" onClick={() => toggleHeaderSort("defense")}>
                        Def{sortIndicator("defense")}
                      </th>
                    )}
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("deadRate")}>
                      Dead %{sortIndicator("deadRate")}
                    </th>
                    <th className="cursor-pointer" onClick={() => toggleHeaderSort("matches")}>
                      Matches{sortIndicator("matches")}
                    </th>
                    {visibleCols.has("tags") && <th>Tags</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredTeams.map((row) => {
                    const starIndex = isLead ? picklist.starred.indexOf(row.team) : -1;
                    const isPicked = isLead && picklist.picked.includes(row.team);
                    const isOut = isLead && picklist.out.includes(row.team);
                    const rating = scoreTeam(row, weights);
                    return (
                      <tr key={row.team} className={isOut || isPicked ? "opacity-55" : undefined}>
                        {isLead && (
                          <td>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Shortlist Team ${row.team}`}
                                className={starIndex >= 0 ? "text-amber-300 font-semibold text-xs flex items-center gap-0.5" : "text-muted-foreground"}
                                onClick={() => toggleStar(row.team)}
                              >
                                <Star size={14} fill={starIndex >= 0 ? "currentColor" : "none"} />
                                {starIndex >= 0 && <span>{starIndex + 1}</span>}
                              </button>
                              {starIndex >= 0 && (onlyStarred || sortBy === "pickOrder") && (
                                <>
                                  <button
                                    type="button"
                                    aria-label={`Move Team ${row.team} up`}
                                    disabled={starIndex === 0}
                                    className="text-muted-foreground disabled:opacity-30"
                                    onClick={() => moveStar(row.team, -1)}
                                  >
                                    <ArrowUp size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Move Team ${row.team} down`}
                                    disabled={starIndex >= picklist.starred.length - 1}
                                    className="text-muted-foreground disabled:opacity-30"
                                    onClick={() => moveStar(row.team, 1)}
                                  >
                                    <ArrowDown size={13} />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                aria-label={`Mark Team ${row.team} picked`}
                                title={isPicked ? "Picked" : "Mark picked"}
                                className={isPicked ? "text-emerald-400" : "text-muted-foreground"}
                                onClick={() => togglePicked(row.team)}
                              >
                                <CheckCircle2 size={14} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Rule out Team ${row.team}`}
                                title={isOut ? "Ruled out (DNP)" : "Rule out (DNP)"}
                                className={isOut ? "text-rose-400" : "text-muted-foreground"}
                                onClick={() => toggleOut(row.team)}
                              >
                                <Ban size={14} />
                              </button>
                            </div>
                          </td>
                        )}
                        <td>
                          <button className="text-left" onClick={() => setDossierTeam(row.team)}>
                            <b className="text-primary">{row.team}</b>
                            {row.name && row.name !== `Team ${row.team}` && (
                              <span className="block text-[11px] text-muted-foreground max-w-[140px] truncate">
                                {row.name}
                              </span>
                            )}
                          </button>
                        </td>
                        {visibleCols.has("customRating") && (
                          <td>
                            {rating !== null ? (
                              <span>
                                <b>{rating.toFixed(1)}</b>
                                {row.matches < 3 && (
                                  <small className="ml-1 text-[10px] text-amber-300">
                                    ({row.matches}m)
                                  </small>
                                )}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                        )}
                        {visibleCols.has("tbaRank") && (
                          <td>{row.tbaRank !== null ? `#${row.tbaRank}` : "—"}</td>
                        )}
                        {visibleCols.has("opr") && (
                          <td>
                            {row.localOpr !== null
                              ? row.localOpr.toFixed(1)
                              : row.tbaOpr !== null
                                ? row.tbaOpr.toFixed(1)
                                : "—"}
                          </td>
                        )}
                        {visibleCols.has("auto") && (
                          <td>{row.matches ? number(row.auto) : "—"}</td>
                        )}
                        {visibleCols.has("teleop") && (
                          <td>{row.matches ? number(row.teleop) : "—"}</td>
                        )}
                        <td>
                          <b>{row.matches ? number(row.total) : "—"}</b>
                        </td>
                        <td>{row.matches ? number(row.last3Total) : "—"}</td>
                        <td>{row.matches ? `${row.climbRate.toFixed(0)}%` : "—"}</td>
                        {visibleCols.has("climbLevel") && (
                          <td>{row.matches ? `L${row.climb.toFixed(1)}` : row.pitClimb || "—"}</td>
                        )}
                        {visibleCols.has("consistency") && (
                          <td>{row.consistency !== null ? `${row.consistency}%` : "—"}</td>
                        )}
                        {visibleCols.has("stdDev") && (
                          <td>{row.fuelStdDev !== null ? `±${row.fuelStdDev.toFixed(1)}` : "—"}</td>
                        )}
                        {visibleCols.has("defense") && (
                          <td>{row.matches ? number(row.defense) : "—"}</td>
                        )}
                        <td>{row.matches ? `${row.deadRate.toFixed(0)}%` : "—"}</td>
                        <td>{row.matches}</td>
                        {visibleCols.has("tags") && (
                          <td>
                            <div className="flex flex-wrap gap-1">
                              {isPicked && <span className="pill text-emerald-300 border-emerald-500/50">Picked</span>}
                              {row.underTrench && <span className="pill">Trench</span>}
                              {(row.pitShootOnMove || row.sotmRate >= 50) && <span className="pill">SOTM</span>}
                              {row.pitPassFuel && <span className="pill">Pass</span>}
                              {row.pit > 0 && <span className="pill">Pit</span>}
                              {row.subjective > 0 && <span className="pill">Subj {row.subjective}</span>}
                            </div>
                          </td>
                        )}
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
                              {info?.name && info.name !== `Team ${teamNum}` ? ` — ${info.name}` : ""}
                              {teamNum === session.homeTeam ? " (Us)" : ""}
                            </strong>
                            <span className="text-xs text-muted-foreground">
                              {info?.tbaRank !== null && info?.tbaRank !== undefined ? `#${info.tbaRank}, ` : ""}
                              OPR {info?.localOpr?.toFixed(1) ?? info?.tbaOpr?.toFixed(1) ?? "—"}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-xs">
                            <span className="pill">
                              Fuel {info?.matches ? info.total.toFixed(1) : "—"} (Auto {info?.matches ? info.auto.toFixed(1) : "—"})
                            </span>
                            {info?.consistency !== null && info?.consistency !== undefined && (
                              <span className="pill">
                                Cons {info.consistency}% (±{info.fuelStdDev?.toFixed(1)})
                              </span>
                            )}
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
                  : chart === "consistency"
                    ? "Fuel vs. scoring consistency"
                    : singleSelectedTeam
                      ? `Team ${singleSelectedTeam.team} fuel over matches`
                      : "Top 20 filtered teams by fuel"}
              </CardTitle>
              <div className="segmented" aria-label="Chart type">
                <button aria-pressed={chart === "fuel"} onClick={() => setChart("fuel")}>
                  {singleSelectedTeam ? "Fuel trend" : "Fuel by team"}
                </button>
                <button aria-pressed={chart === "consistency"} onClick={() => setChart("consistency")}>
                  Consistency vs fuel
                </button>
                <button aria-pressed={chart === "bubble"} onClick={() => setChart("bubble")}>
                  Fuel vs climb
                </button>
              </div>
            </CardHeader>
            <CardContent>
              {(chart === "consistency" ? consistencyChartTeams.length : chartTeams.length) ? (
                <div className="chart-height">
                  <ResponsiveContainer width="100%" height="100%">
                    {chart === "bubble" || chart === "consistency" ? (
                      <ScatterChart margin={{ right: 20, bottom: 20 }}>
                        <CartesianGrid stroke="#2a3544" />
                        <XAxis type="number" dataKey="total" name="Average fuel" />
                        <YAxis
                          type="number"
                          dataKey={chart === "consistency" ? "consistency" : "climbRate"}
                          name={chart === "consistency" ? "Consistency" : "Climb success"}
                          unit="%"
                          domain={[0, 100]}
                        />
                        <ZAxis dataKey="matches" name="Matches" range={[60, 400]} />
                        <Tooltip
                          cursor={{ strokeDasharray: "3 3" }}
                          content={({ active, payload }) => {
                            const row = payload?.[0]?.payload;
                            return active && row ? (
                              <div className="chart-tooltip">
                                <strong>Team {row.team}</strong>
                                <p>
                                  Average fuel: {number(row.total)}
                                  {row.fuelStdDev !== null ? ` (±${row.fuelStdDev.toFixed(1)})` : ""}
                                </p>
                                {row.consistency !== null && <p>Consistency: {row.consistency}%</p>}
                                <p>Climb success: {row.climbRate.toFixed(0)}%</p>
                                <p>{row.matches} matches</p>
                              </div>
                            ) : null;
                          }}
                        />
                        <Scatter
                          name="Teams"
                          data={chart === "consistency" ? consistencyChartTeams : chartTeams}
                          fill={chart === "consistency" ? "#38bdf8" : "#fb7185"}
                        />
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
                <p className="empty">
                  {chart === "consistency"
                    ? "Need 2+ matches per team to plot scoring consistency."
                    : "No objective reports match the current filters."}
                </p>
              )}
            </CardContent>
          </Card>

          {!!singleTeamObjective.length && (
            <Card>
              <CardHeader>
                <CardTitle>Fuel distribution — Team {singleSelectedTeam?.team}</CardTitle>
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
                          ({report.mode}, {formatPersonName(report.scoutName)})
                        </span>
                        <small>
                          {report.matchId ?? "Pit interview"} —{" "}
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
          pickRank={
            isLead && picklist.starred.includes(activeDossier.team)
              ? picklist.starred.indexOf(activeDossier.team) + 1
              : null
          }
          isPicked={isLead && picklist.picked.includes(activeDossier.team)}
          isOut={isLead && picklist.out.includes(activeDossier.team)}
          customRating={scoreTeam(activeDossier, weights)}
          showCustomRating={customRating || visibleCols.has("customRating")}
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
          onToggleStar={isLead ? toggleStar : undefined}
          onMoveStar={isLead ? moveStar : undefined}
          onTogglePicked={isLead ? togglePicked : undefined}
          onToggleOut={isLead ? toggleOut : undefined}
          onEditReport={isLead ? (report) => void startEdit(report) : undefined}
          onClose={() => setDossierTeam(null)}
        />
      )}
    </div>
  );
}
