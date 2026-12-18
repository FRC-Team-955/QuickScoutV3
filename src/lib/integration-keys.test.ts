import { expect, it, vi } from "vitest";
vi.mock("./firebase", () => ({ db: {} }));
import { acknowledgeIntegrationKeys, receiveIntegrationKeys } from "./use-integration-keys";
import { initialSession } from "./model";
import { buildPublishedSchedule } from "./sync";

it("loads shared keys on a new lead device without copying unrelated settings", () => {
  const session = receiveIntegrationKeys(initialSession(), { tbaApiKey: "tba-test", nexusApiKey: "nexus-test", unrelated: "ignored" });
  expect(session.tbaApiKey).toBe("tba-test");
  expect(session.nexusApiKey).toBe("nexus-test");
  expect(session).not.toHaveProperty("unrelated");
  expect(JSON.stringify(buildPublishedSchedule(session))).not.toContain("tba-test");
  expect(JSON.stringify(buildPublishedSchedule(session))).not.toContain("nexus-test");
});

it("migrates local keys only if there is no shared document", () => {
  const session = { ...initialSession(), tbaApiKey: "old-local" };
  expect(receiveIntegrationKeys(session, undefined).integrationKeyChanges).toEqual({ tbaApiKey: "old-local" });
  const shared = receiveIntegrationKeys(session, { tbaApiKey: "shared" });
  expect(shared.tbaApiKey).toBe("shared");
  expect(shared.integrationKeyChanges).toBeUndefined();
  expect(receiveIntegrationKeys(session, {}).tbaApiKey).toBe("");
});

it("keeps pending offline changes and newer edits when an older upload completes", () => {
  const session = {
    ...initialSession(), tbaApiKey: "new", nexusApiKey: "nexus-test",
    integrationKeyChanges: { tbaApiKey: "new", nexusApiKey: "nexus-test" },
  };
  expect(receiveIntegrationKeys(session, { tbaApiKey: "old" }).tbaApiKey).toBe("new");
  const acknowledged = acknowledgeIntegrationKeys(session, { tbaApiKey: "old", nexusApiKey: "nexus-test" });
  expect(acknowledged.integrationKeyChanges).toEqual({ tbaApiKey: "new" });
  expect(acknowledgeIntegrationKeys(acknowledged, { tbaApiKey: "new" }).integrationKeyChanges).toEqual({});
});

it("allows a pending intentional key removal to be shared", () => {
  const session = { ...initialSession(), tbaApiKey: "", integrationKeyChanges: { tbaApiKey: "" } };
  expect(receiveIntegrationKeys(session, { tbaApiKey: "old" }).tbaApiKey).toBe("");
  expect(acknowledgeIntegrationKeys(session, { tbaApiKey: "" }).integrationKeyChanges).toEqual({});
});
