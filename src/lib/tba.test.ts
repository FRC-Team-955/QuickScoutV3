import { expect, it } from "vitest";
import { buildStreamUrl, youtubeVideoId } from "./tba";

it("accepts YouTube watch, short, and live links", () => {
  for (const link of [
    "https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=20",
    "https://youtu.be/aqz-KE-bpKQ",
    "https://www.youtube.com/live/aqz-KE-bpKQ",
  ]) expect(youtubeVideoId(link)).toBe("aqz-KE-bpKQ");
});
it("rejects other hosts and invalid video IDs", () => {
  for (const link of ["javascript:alert(1)", "https://example.com/watch?v=aqz-KE-bpKQ", "https://youtube.com/watch?v=bad"])
    expect(youtubeVideoId(link)).toBeNull();
});
it("starts YouTube playback muted and inline", () => {
  const url = new URL(buildStreamUrl({ type: "youtube", channel: "aqz-KE-bpKQ" })!);
  expect(url.pathname).toBe("/embed/aqz-KE-bpKQ");
  expect(url.searchParams.get("autoplay")).toBe("1");
  expect(url.searchParams.get("mute")).toBe("1");
  expect(url.searchParams.get("playsinline")).toBe("1");
});

it("explains missing TBA setup without asking scouts to edit environment files", async () => {
  const { fetchEvent } = await import("./tba");
  await expect(fetchEvent("2026joh", new AbortController().signal, "")).rejects.toThrow("Lead desk");
});
