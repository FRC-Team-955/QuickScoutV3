import { describe, expect, it, vi } from "vitest";
vi.mock("./firebase", () => ({ db: {} }));
import { matchesFieldRule, RANK_PRESETS, scoreTeam, scoutRankings, summarizeTeams } from "./analytics";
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

describe("analytics search, summary, and weighting", () => {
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
    expect(t955.searchText).toContain("brownout recovery");
    expect(matchesFieldRule(t955.teamReports, { fieldKey: "driverSynchronization", op: "contains", value: "brownout" })).toBe(true);
    expect(matchesFieldRule(t955.teamReports, { fieldKey: "autoFuel", op: "gte", value: "5" })).toBe(true);
    expect(matchesFieldRule(t955.teamReports, { fieldKey: "autoFuel", op: "gte", value: "10" })).toBe(false);

    const climbHeavy = scoreTeam(t955, RANK_PRESETS.climb.weights);
    expect(climbHeavy).toBeGreaterThan(scoreTeam(summary[1], RANK_PRESETS.climb.weights));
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
