import { afterEach, expect, it, vi } from "vitest";
import { fetchNexus, parseNexus } from "./nexus";

afterEach(() => vi.unstubAllGlobals());

it("shares only queue information, without unrelated Nexus data", () => {
  expect(parseNexus({
    eventKey: "2026joh", nowQueuing: "Qual 1", dataAsOfTime: 100,
    matches: [{ label: "Qual 1", status: null, redTeams: ["955"], times: { estimatedQueueTime: 200, actualStartTime: 99 } }],
    announcements: ["not needed"], partsRequests: ["not needed"],
  })).toEqual({
    eventKey: "2026joh", nowQueuing: "Qual 1", dataAsOfTime: 100,
    matches: [{ label: "Qual 1", redTeams: ["955"], times: { estimatedQueueTime: 200 } }],
  });
  expect(parseNexus({ eventKey: "x", nowQueuing: null, matches: [{ label: "Q1", redTeams: "955" }] })).toBeNull();
});

it("uses the lead-provided key without including it in the shared result", async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ nowQueuing: null, matches: [] }) });
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  const status = await fetchNexus("2026joh", signal, "test-lead-key");
  expect(fetcher).toHaveBeenCalledWith("https://frc.nexus/api/v1/event/2026joh", { signal, headers: { "Nexus-Api-Key": "test-lead-key" } });
  expect(status).toEqual({ eventKey: "2026joh", nowQueuing: null, matches: [] });
  expect(JSON.stringify(status)).not.toContain("test-lead-key");
});
