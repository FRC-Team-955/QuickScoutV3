import { describe, expect, it, vi } from "vitest";
vi.mock("./firebase", () => ({ db: {} }));
import { fuelHistory, summarizeTeams } from "./analytics";
import { compareMatches } from "./tba";
import { initialSession, removePitAuto, submitDraft, type Match, type Report } from "./model";
import { parseReports, reportCsv } from "./transfer";

const report = (overrides: Partial<Report> = {}): Report => ({
  id: "r1", ownerUid: "scout", scoutId: "device", scoutName: "Scout", submittedAt: 100,
  eventKey: "demo", matchId: "demo-qm1", mode: "objective", team: 955,
  values: { autoFuel: 10, teleopFuel: 20, climb: "L2" }, ...overrides,
});

describe("walkthrough regressions", () => {
  it("keeps qualifications before playoffs when a manual match is added", () => {
    const matches: Match[] = [
      { id: "final", number: 1, level: "f", teams: [] },
      { id: "q126", number: 126, level: "qm", manual: true, teams: [] },
      { id: "q2", number: 2, level: "qm", setNumber: 1, teams: [] },
      { id: "semi", number: 1, level: "sf", teams: [] },
    ];
    expect(matches.sort(compareMatches).map(m => m.id)).toEqual(["q2", "q126", "semi", "final"]);
  });
  it("preserves author and original timestamp through an edit and backup round trip", () => {
    const original = report();
    const session = { ...initialSession(), name: "Lead", reports: [original], draft: { ...original, values: { autoFuel: 15 } } };
    const edited = submitDraft(session, 200, "Lead").reports[0];
    expect(edited).toMatchObject({ ownerUid: "scout", scoutName: "Scout", submittedAt: 100, editedAt: 200, editedBy: "Lead" });
    expect(parseReports({ reports: [edited] }, "demo")[0]).toEqual(edited);
  });
  it("averages duplicate observers per match in fuel history", () => {
    const rows = [report(), report({ id: "r2", values: { autoFuel: 20, teleopFuel: 40 } }), report({ id: "r3", matchId: "demo-qm2", values: { autoFuel: 5, teleopFuel: 15 } })];
    const schedule: Match[] = [1, 2].map(number => ({ id: `demo-qm${number}`, number, teams: [955] }));
    expect(fuelHistory(rows, schedule)).toEqual([{ match: "Qual 1", auto: 15, teleop: 30 }, { match: "Qual 2", auto: 5, teleop: 15 }]);
    expect(summarizeTeams(rows)[0].total).toBe(32.5);
  });
  it("uses qualification matches for the shared local OPR", () => {
    const qual: Match = { id: "q1", number: 1, level: "qm", teams: [1, 2, 3, 4, 5, 6], redScore: 60, blueScore: 30 };
    const final: Match = { ...qual, id: "f1", level: "f", redScore: 900 };
    expect(summarizeTeams([], { schedule: [qual, final] }).find(t => t.team === 1)?.localOpr)
      .toBeCloseTo(summarizeTeams([], { schedule: [qual] }).find(t => t.team === 1)!.localOpr!);
  });
  it("removes an auto and renumbers the remaining answers", () => {
    expect(removePitAuto({ autoCount: 3, "robot-strengths": "Fast", "auto_1_auto-description": "One", "auto_2_auto-description": "Two", "auto_3_estimated-fuel": 30 }, 2)).toEqual({ autoCount: 2, "robot-strengths": "Fast", "auto_1_auto-description": "One", "auto_2_estimated-fuel": 30 });
  });
  it("escapes report CSV quotes, commas, and newlines", () => {
    const csv = reportCsv([report({ values: { notes: 'Fast, "accurate"\nclimber' } })]);
    expect(csv).toContain('"Fast, ""accurate""\nclimber"');
  });
});
