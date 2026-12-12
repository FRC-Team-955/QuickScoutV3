import { describe, expect, it, vi } from "vitest";
vi.mock("./firebase", () => ({ db: {} }));
import { acknowledgeUpload, buildPublishedSchedule, parseQueueDoc } from "./sync";
import { mergeScannedReports } from "./transfer";
import { applyPublishedSchedule, initialSession, offlinePlanForDay, parseOfflinePlan, reserveOfflineStation, submitDraft, suggestTeam, type OfflinePlan, type Report } from "./model";

const report = (): Report => ({
  id: "report", ownerUid: "author", scoutId: "device", scoutName: "Scout",
  mode: "objective", eventKey: "demo", matchId: "demo-qm1", team: 955,
  submittedAt: 100, values: { autoFuel: 5, notes: "" },
});

describe("upload acknowledgments and relays", () => {
  it("keeps an edit queued when the earlier version finishes uploading", () => {
    const sent = report();
    const session = { ...initialSession(), name: "Scout", reports: [sent], outbox: [sent.id] };
    const edited = submitDraft({ ...session, draft: { ...sent, values: { autoFuel: 9 } } }, 200);
    const acknowledged = acknowledgeUpload(edited, sent, 300);
    expect(acknowledged.outbox).toEqual([sent.id]);
    expect(acknowledged.reports[0].values.autoFuel).toBe(9);
    expect(acknowledgeUpload(acknowledged, edited.reports[0]).outbox).toEqual([]);
  });

  it("acknowledges only the uploaded ID and keeps other pending work", () => {
    const sent = report();
    const session = { ...initialSession(), reports: [sent], outbox: [sent.id, "new-report"] };
    expect(acknowledgeUpload(session, sent).outbox).toEqual(["new-report"]);
    expect(session.outbox).toEqual([sent.id, "new-report"]);
  });

  it("lets another scout relay the exact report, including empty answers", () => {
    const sent = report();
    const result = mergeScannedReports(initialSession(), [sent], { uid: "relay", isLead: false });
    expect(result.session.outbox).toEqual([sent.id]);
    expect(result.session.reports[0]).toEqual(sent);
    const retry = mergeScannedReports({ ...result.session, outbox: [] }, [sent], { uid: "relay", isLead: false });
    expect(retry.session.outbox).toEqual([sent.id]);
    expect(retry.session.reports).toHaveLength(1);
    expect(retry.duplicates).toBe(1);
  });
});

const morningPlan = (): OfflinePlan => ({
  id: "morning", updatedAt: 100,
  assignments: Object.fromEntries((["objective", "subjective"] as const).flatMap((mode) =>
    [0, 1, 2, 3, 4, 5].map((station) => [`${mode}-${station}`, { name: `Scout ${station}`, mode, station }]),
  )),
});

describe("cached morning coverage", () => {
  it("automatically fills six unique stations and keeps each scout's station on reconnect", () => {
    let plan = offlinePlanForDay(undefined, "2026-12-11");
    for (let i = 0; i < 6; i++) plan = reserveOfflineStation(plan, `scout-${i}`, `Scout ${i}`);
    expect(Object.values(plan.assignments).map((row) => row.station)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(reserveOfflineStation(plan, "scout-2", "Scout 2", true)).toBe(plan);
    const extra = reserveOfflineStation(plan, "extra", "Extra");
    expect(extra.assignments.extra.backup).toBe(true);
    expect(parseOfflinePlan(extra)).toBe(extra);
    expect(extra.assignments["scout-2"]).toEqual(plan.assignments["scout-2"]);
  });

  it("fills subjective stations only for willing extra scouts", () => {
    let plan = offlinePlanForDay(undefined, "2026-12-11");
    for (let i = 0; i < 12; i++) plan = reserveOfflineStation(plan, `scout-${i}`, `Scout ${i}`, true);
    expect(Object.values(plan.assignments).filter((row) => row.mode === "objective")).toHaveLength(6);
    expect(Object.values(plan.assignments).filter((row) => row.mode === "subjective").map((row) => row.station)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("preserves today's roster on republish and starts fresh for the next day", () => {
    const plan = reserveOfflineStation(offlinePlanForDay(undefined, "2026-12-11"), "scout", "Scout");
    expect(offlinePlanForDay(plan, "2026-12-11")).toBe(plan);
    const tomorrow = offlinePlanForDay(plan, "2026-12-12");
    expect(tomorrow.id).not.toBe(plan.id);
    expect(tomorrow.assignments).toEqual({});
    const session = { ...initialSession(), offlinePlans: { demo: plan } };
    const next = applyPublishedSchedule(session, { ...buildPublishedSchedule(session), offlinePlan: tomorrow });
    expect(next.offlinePlans?.demo.id).toBe(tomorrow.id);
    expect(applyPublishedSchedule(next, { ...buildPublishedSchedule(session), offlinePlan: plan }).offlinePlans?.demo.id).toBe(tomorrow.id);
  });

  it("covers all six robots in both modes across matches despite different local report caches", () => {
    const base = initialSession();
    for (const match of base.schedule) {
      for (const mode of ["objective", "subjective"] as const) {
        const covered = [0, 1, 2, 3, 4, 5].map((station) => {
          const local = {
            ...base, offline: true, offlinePlans: { demo: morningPlan() },
            reports: [{ ...report(), matchId: match.id, team: match.teams[station] }],
          };
          return suggestTeam(local, match, mode, `${mode}-${station}`);
        });
        expect(covered).toEqual(match.teams);
        expect(new Set(covered).size).toBe(6);
      }
    }
  });

  it("does not silently assign an unplanned scout or a different mode", () => {
    const session = { ...initialSession(), offline: true, offlinePlans: { demo: morningPlan() } };
    expect(suggestTeam(session, session.schedule[0], "objective", "new-scout")).toBeNull();
    expect(suggestTeam(session, session.schedule[0], "subjective", "objective-0")).toBeNull();
  });

  it("rejects overlapping station assignments in the same mode", () => {
    const plan = morningPlan();
    plan.assignments["objective-1"].station = 0;
    expect(parseOfflinePlan(plan)).toBeUndefined();
  });

  it("publishes and caches the full plan without disturbing an active draft", () => {
    const session = { ...initialSession(), offlinePlans: { demo: morningPlan() } };
    const schedule = buildPublishedSchedule(session);
    const received = parseQueueDoc(JSON.parse(JSON.stringify({ scheduleState: schedule }))).scheduleState!;
    const scout = { ...initialSession(), draft: report() };
    const cached = applyPublishedSchedule(scout, received);
    expect(cached.offlinePlans?.demo).toEqual(morningPlan());
    expect(cached.draft).toBe(scout.draft);
    const older = { ...received, offlinePlan: { ...morningPlan(), updatedAt: 50 } };
    expect(applyPublishedSchedule(cached, older).offlinePlans?.demo.updatedAt).toBe(100);
  });

  it("keeps a stable fallback station even without a downloaded plan", () => {
    const session = { ...initialSession(), offline: true };
    const positions = session.schedule.map((match) => match.teams.indexOf(suggestTeam(session, match, "objective", "scout")!));
    expect(new Set(positions).size).toBe(1);
  });
});
