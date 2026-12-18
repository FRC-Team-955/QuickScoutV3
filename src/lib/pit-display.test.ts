import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PitDisplay from "../pages/PitDisplay";
import { initialSession } from "./model";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

beforeEach(() => vi.stubEnv("VITE_NEXUS_API_KEY", ""));
afterEach(() => vi.unstubAllEnvs());

it("shows the YouTube input immediately when no webcast is cached", () => {
  const session = initialSession();
  session.events = {};
  const html = renderToStaticMarkup(createElement(PitDisplay, { session, network: true }));
  expect(html).toContain('type="url"');
  expect(html).toContain('value="custom" selected=""');
  expect(html).not.toContain("API key");
  expect(html).not.toContain("Refresh queue");
});

it("keeps the event webcast selected when one is available", () => {
  const session = initialSession();
  session.events.demo = {
    key: "demo", name: "Demo", matches: [], teams: [], updatedAt: 100,
    webcasts: [{ type: "youtube", channel: "skZTO76_SB4" }], officialOprs: {}, warnings: [],
  };
  const html = renderToStaticMarkup(createElement(PitDisplay, { session, network: true }));
  expect(html).not.toContain('type="url"');
  expect(html).toContain('value="0" selected=""');
});


it("shows queue times shared by lead without any device key", () => {
  const session = initialSession();
  session.nexus.demo = { eventKey: "2026joh", nowQueuing: "Qual 127", matches: [] };
  const html = renderToStaticMarkup(createElement(PitDisplay, { session, network: true }));
  expect(html).toContain("Qual 127");
  expect(html).not.toContain("API key");
});
