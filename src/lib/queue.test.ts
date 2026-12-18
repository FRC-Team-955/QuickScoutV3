import { beforeEach, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({ data: {} as Record<string, any>, writes: [] as any[] }));
vi.mock("./firebase", () => ({ db: {} }));
vi.mock("firebase/firestore", () => ({
  doc: () => "queue/test",
  runTransaction: async (_db: unknown, run: (transaction: unknown) => Promise<unknown>) => run({
    get: async () => ({ data: () => fake.data, exists: () => true }),
    set: (_ref: unknown, data: Record<string, unknown>, options: { mergeFields: string[] }) => {
      fake.writes.push({ data, options });
      for (const field of options.mergeFields) fake.data[field] = data[field];
    },
    update: (_ref: unknown, data: Record<string, unknown>) => { fake.writes.push({ data }); },
  }),
  deleteDoc: vi.fn(), setDoc: vi.fn(),
}));
import { buildPublishedSchedule, joinSharedQueue, parseQueueDoc, publishSharedSchedule, registerOfflineStation } from "./sync";
import { initialSession, offlinePlanForDay } from "./model";

beforeEach(() => { fake.data = {}; fake.writes = []; });
it("clears an old match pin and removes departed scouts from the published queue", async () => {
  const session = { ...initialSession(), name: "Lead", preferredMatchId: undefined };
  fake.data = { scheduleState: { ...buildPublishedSchedule(session), preferredMatchId: session.schedule[0].id }, participants: [], queue: { stale: ["gone", "Gone", session.schedule[0].id, 955] } };
  await publishSharedSchedule(session);
  expect(parseQueueDoc(fake.data).scheduleState?.preferredMatchId).toBeUndefined();
  expect(parseQueueDoc(fake.data).queue).toEqual([]);
});
it("a scout claim changes queue membership and its own station, without republishing lead settings", async () => {
  const session = { ...initialSession(), name: "Scout" };
  fake.data = { scheduleState: { ...buildPublishedSchedule(session), offlinePlan: offlinePlanForDay(undefined, "2026-12-15") }, participants: [], queue: {} };
  await joinSharedQueue(session, "scout");
  const data = fake.writes[0].data;
  expect(Object.keys(data).sort()).toEqual(["participants", "queue", "scheduleState.offlinePlan"]);
  expect(data["scheduleState.offlinePlan"].assignments.scout.station).toBe(0);
  expect(data.participants[0].uid).toBe("scout");
});
it("reconnecting with an assigned offline station does not write the roster again", async () => {
  const session = { ...initialSession(), name: "Scout" };
  const plan = offlinePlanForDay(undefined, "2026-12-15");
  plan.assignments.scout = { station: 2, name: "Scout", mode: "objective" };
  fake.data = { scheduleState: { ...buildPublishedSchedule(session), offlinePlan: plan }, participants: [], queue: {} };
  await registerOfflineStation(session, "scout");
  expect(fake.writes).toEqual([]);
});

it("publishes mode changes with a monotonic revision", async () => {
  const { publishCollectionMode } = await import("./sync");
  fake.data = { collectionMode: { offline: true, updatedAt: Date.now() + 100000, revision: 8 } };
  const command = await publishCollectionMode(false, "lead");
  expect(command).toMatchObject({ offline: false, revision: 9, updatedBy: "lead" });
  expect(fake.data.collectionMode).toEqual(command);
  expect(fake.writes[0].options.mergeFields).toEqual(["collectionMode"]);
});
