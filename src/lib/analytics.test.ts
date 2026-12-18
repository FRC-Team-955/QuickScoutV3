import { describe, expect, it, vi } from "vitest";
vi.mock("./firebase", () => ({ db: {} }));
import { compareTeams, matchesFieldRule, RANK_PRESETS, scoreTeam, scoutRankings, summarizeTeams } from "./analytics";
import { applyPublishedSchedule, formatPersonName, initialSession, type Report } from "./model";
import { buildPublishedSchedule, parseQueueDoc } from "./sync";

const mkReport = (overrides: Partial<Report>): Report => ({
  id: crypto.randomUUID(),
  ownerUid: "u1",
  scoutId: "s1",
  scoutName: "Alex",
  mode: "objective",
  eventKey: "2026joh",
  matchId: "2026joh_qm1",
  team: 955,
  submittedAt: 100,
  values: {},
  ...overrides,
});

describe("analytics search, summary, consistency, and sorting", () => {
  it("includes zero-report event teams and searches across subjective text fields", () => {
    const reports: Report[] = [
      mkReport({ team: 955, values: { autoFuel: 6, teleopFuel: 20, climb: "L3", defense: "Good" } }),
      mkReport({
        team: 955,
        mode: "subjective",
        values: { driverSynchronization: "Sharp passing and brownout recovery", weaknesses: "Slow climb" },
      }),
      mkReport({
        team: 955,
        mode: "pit",
        matchId: null,
        values: { "size-constraints": 'Under Trench height (22.25")', autoCount: 1, "climb-level": "L3" },
      }),
    ];

    const summary = summarizeTeams(reports, {
      eventTeams: [
        { number: 955, name: "CV Robotics" },
        { number: 1540, name: "Flaming Chickens" },
      ],
    });

    expect(summary.map((r) => r.team)).toEqual([955, 1540]);
    const t955 = summary[0];
    expect(t955.underTrench).toBe(true);
    expect(t955.climb).toBe(3);
    expect(t955.consistency).toBeNull(); // Only 1 match -> no false consistency score
    expect(t955.searchText).toContain("brownout recovery");
    expect(matchesFieldRule(t955.teamReports, { fieldKey: "driverSynchronization", op: "contains", value: "brownout" })).toBe(true);
    expect(matchesFieldRule(t955.teamReports, { fieldKey: "autoFuel", op: "gte", value: "5" })).toBe(true);
    expect(matchesFieldRule(t955.teamReports, { fieldKey: "autoFuel", op: "gte", value: "10" })).toBe(false);

    expect(scoreTeam(summary[1], RANK_PRESETS.climb.weights)).toBeNull();
    expect(scoreTeam(t955, RANK_PRESETS.climb.weights)).toBeGreaterThan(0);
  });

  it("computes consistency, weights sample evidence, and keeps missing values at bottom when sorting", () => {
    const consistentReports = [1, 2, 3, 4, 5, 6].map((n) =>
      mkReport({ team: 955, matchId: `2026joh_qm${n}`, values: { autoFuel: 5, teleopFuel: 25, climb: "L2" } }),
    );
    const erraticReports = [
      mkReport({ team: 749, matchId: "2026joh_qm1", values: { autoFuel: 10, teleopFuel: 40, climb: "L2" } }),
      mkReport({ team: 749, matchId: "2026joh_qm2", values: { autoFuel: 0, teleopFuel: 2, dead: "Yes" } }),
    ];
    const oneMatchWonder = [
      mkReport({ team: 997, matchId: "2026joh_qm1", values: { autoFuel: 10, teleopFuel: 28, climb: "L3" } }),
    ];

    const summary = summarizeTeams([...consistentReports, ...erraticReports, ...oneMatchWonder], {
      eventTeams: [
        { number: 955, name: "CVR" },
        { number: 749, name: "749" },
        { number: 997, name: "Spartan" },
        { number: 2471, name: "Mean Machine" }, // 0 matches, has TBA OPR
      ],
      eventData: {
        key: "2026joh",
        name: "Event",
        updatedAt: 0,
        matches: [],
        teams: [],
        webcasts: [],
        officialOprs: { frc2471: 55.2 },
        warnings: [],
      },
    });

    const byTeam = new Map(summary.map((r) => [r.team, r]));
    expect(byTeam.get(955)!.consistency).toBe(100);
    expect(byTeam.get(749)!.consistency!).toBeLessThan(40);
    expect(byTeam.get(997)!.consistency).toBeNull();

    // 6 consistent matches should beat 1 slightly higher scoring match under balanced custom rating
    const weights = RANK_PRESETS.balanced.weights;
    expect(scoreTeam(byTeam.get(955)!, weights)!).toBeGreaterThan(scoreTeam(byTeam.get(997)!, weights)!);

    // Dead % ascending puts 0% (955 & 997) BEFORE 50% (749), and keeps 0-match 2471 at the bottom
    const ascDead = [...summary].sort((a, b) => compareTeams(a, b, "deadRate", true, weights));
    expect(ascDead.map((r) => r.team)).toEqual([955, 997, 749, 2471]);

    // OPR ascending/descending uses combined Local ?? TBA OPR and puts missing OPR teams at the bottom
    const descOpr = [...summary].sort((a, b) => compareTeams(a, b, "opr", false, weights));
    expect(descOpr[0].team).toBe(2471);
    const ascOpr = [...summary].sort((a, b) => compareTeams(a, b, "opr", true, weights));
    expect(ascOpr[0].team).toBe(2471);

    // Pick order keeps #1, #2 in order, non-shortlisted below
    const pickSorted = [...summary].sort((a, b) => compareTeams(a, b, "pickOrder", true, weights, [749, 955]));
    expect(pickSorted.slice(0, 2).map((r) => r.team)).toEqual([749, 955]);
  });

  it("syncs lead absent marks through published schedules", () => {
    const leadSession = { ...initialSession(), absent: { "demo-qm1": [749] } };
    const published = buildPublishedSchedule(leadSession);
    const parsed = parseQueueDoc(JSON.parse(JSON.stringify({ scheduleState: published }))).scheduleState!;
    const scoutSession = applyPublishedSchedule(initialSession(), parsed);
    expect(scoutSession.absent).toEqual({ "demo-qm1": [749] });
  });

  it("formats first.last school emails into First Last everywhere", () => {
    expect(formatPersonName("jane.doe@student.csd509j.net")).toBe("Jane Doe");
    expect(formatPersonName("Existing Name")).toBe("Existing Name");
    const ranked = scoutRankings([
      mkReport({ scoutId: "dev1", scoutName: "john.smith@student.csd509j.net" }),
    ]);
    expect(ranked[0].name).toBe("John Smith");
  });
});


describe("scout account identity", () => {
  it("combines one scout across browsers and keeps totals and latest name", () => {
    const rows = scoutRankings([
      mkReport({ ownerUid: "arin", scoutId: "phone", scoutName: "arin.jander@student.csd509j.net", submittedAt: 100 }),
      mkReport({ ownerUid: "arin", scoutId: "incognito", scoutName: "Arin Jander", mode: "subjective", submittedAt: 200 }),
      mkReport({ ownerUid: "arin", scoutId: "laptop", scoutName: "Arin Jander", mode: "pit", matchId: null, submittedAt: 150 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Arin Jander", objective: 1, subjective: 1, pit: 1, total: 3, last: 200 });
  });
  it("keeps different accounts separate even on one device or with identical names", () => {
    const rows = scoutRankings([
      mkReport({ ownerUid: "person-a", scoutId: "shared-laptop", scoutName: "Alex" }),
      mkReport({ ownerUid: "person-b", scoutId: "shared-laptop", scoutName: "Alex" }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.total)).toEqual([1, 1]);
  });
});
