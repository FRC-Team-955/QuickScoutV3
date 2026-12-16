import { Maximize, Minimize } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import MatchCard from "@/components/MatchCard";
import { buildStreamUrl, youtubeVideoId, played } from "@/lib/tba";
import { fetchNexus, formatCountdown } from "@/lib/nexus";
import type { Session } from "@/lib/model";
import type { ChangeSession } from "@/lib/use-session";

export default function PitDisplay({
  session,
  change,
  network,
}: {
  session: Session;
  change: ChangeSession;
  network: boolean;
}) {
  const displayRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [stream, setStream] = useState(false);
  const [webcastIndex, setWebcastIndex] = useState(0);
  const [customStream, setCustomStream] = useState(false);
  const [youtubeLink, setYoutubeLink] = useState("");
  const [nexusKey, setNexusKey] = useState(
    session.nexusKeys[session.eventKey] ?? (session.eventKey === "demo" ? "2026joh" : session.eventKey),
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    controller.current?.abort();
    setLoading(false);
    return () => controller.current?.abort();
  }, [network, session.eventKey]);
  useEffect(() => { setStream(false); setCustomStream(false); setWebcastIndex(0); }, [session.eventKey]);
  useEffect(() => {
    controller.current?.abort();
    setLoading(false);
    setError("");
  }, [nexusKey]);
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === displayRef.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  async function toggleFullscreen() {
    setFullscreenError("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await displayRef.current?.requestFullscreen();
    } catch {
      setFullscreenError("Fullscreen unavailable. Try your browser's fullscreen command.");
    }
  }
  const cached = session.nexus[nexusKey];
  const queue = cached?.matches.find(
    (match) =>
      [...(match.redTeams ?? []), ...(match.blueTeams ?? [])].some(
        (team) => String(team).replace(/^frc/, "") === String(session.homeTeam),
      ) && !/played|complete/i.test(match.status ?? ""),
  );
  const webcast = session.events[session.eventKey]?.webcasts[webcastIndex];
  const customId = youtubeVideoId(youtubeLink);
  const streamUrl = buildStreamUrl(customStream ? customId ? { type: "youtube", channel: customId } : undefined : webcast);
  const upcomingIndex = session.schedule.findIndex((match) => !played(match));
  const nextIndex = upcomingIndex < 0 ? session.schedule.length - 1 : upcomingIndex;
  const nearby = session.schedule.slice(Math.max(0, nextIndex - 2), nextIndex + 3);
  const nextHome = session.schedule.find((match) => match.teams.includes(session.homeTeam) && !played(match));
  async function refreshNexus() {
    if (!network || loading) return;
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => request.abort(), 10000);
    try {
      const status = await fetchNexus(nexusKey, request.signal);
      if (!request.signal.aborted)
        await change((current) => ({ ...current, nexus: { ...current.nexus, [nexusKey]: status } }));
    } catch (error) {
      if (controller.current === request)
        setError(
          request.signal.aborted
            ? "Queue refresh stopped."
            : String(error instanceof Error ? error.message : error),
        );
    } finally {
      clearTimeout(timer);
      if (controller.current === request) setLoading(false);
    }
  }
  return (
    <div ref={displayRef} className="pit-display">
      <div className="pit-display-header">
        <h2>Team {session.homeTeam}<time>{new Date(now).toLocaleTimeString()}</time></h2>
        <Button variant="outline" onClick={() => void toggleFullscreen()}>
          {fullscreen ? <Minimize /> : <Maximize />}{fullscreen ? "Exit fullscreen" : "Fullscreen"}
        </Button>
      </div>
      {fullscreenError && <p role="alert">{fullscreenError}</p>}
      <div className="pit-display-grid">
        <div className="pit-matches">
          <h3>Nearby matches</h3>
          {nearby.map((match) => (
            <MatchCard key={match.id} match={match} homeTeam={session.homeTeam} />
          ))}
        </div>
        <div className="pit-webcast">
          <div className="pit-video">
            {stream && streamUrl && network ? (
              <iframe
                className="stream-frame"
                src={streamUrl}
                title="Event livestream"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            ) : (
              <div className="stream-placeholder">
                <span>LIVE</span>
                <h3>
                  {!network
                    ? "No network"
                    : customStream
                      ? customId ? "Video ready" : "Paste a YouTube link"
                      : webcast ? "Event stream ready" : "No webcast in cache"}
                </h3>
              </div>
            )}
          </div>
          <div className="pit-stream-controls">
              <label>
                Webcast
                <select
                  className="field mt-2"
                  value={customStream ? "custom" : webcastIndex}
                  onChange={(event) => {
                    setCustomStream(event.target.value === "custom");
                    if (event.target.value !== "custom") setWebcastIndex(Number(event.target.value));
                    setStream(false);
                  }}
                >
                  {(session.events[session.eventKey]?.webcasts ?? []).map((webcast, index) => (
                    <option key={index} value={index}>
                      {webcast.type === "youtube" ? "YouTube" : webcast.type} {index + 1}
                    </option>
                  ))}
                  <option value="custom">Use a YouTube link</option>
                </select>
              </label>
              {customStream && <label>YouTube link
                <Input className="mt-2" type="url" placeholder="https://www.youtube.com/watch?v=…" value={youtubeLink} onChange={e => { setYoutubeLink(e.target.value); setStream(false); }} />
              </label>}
            <Button
              variant="outline"
              disabled={!streamUrl || !network}
              onClick={() => setStream(!stream)}
            >
              {stream ? "Stop stream" : "Load stream"}
            </Button>
            <p className="text-sm text-muted-foreground">
              Next match for Team {session.homeTeam}:{" "}
              <b>{nextHome?.label ?? (nextHome ? `Qual ${nextHome.number}` : "No upcoming match cached")}</b>
            </p>
          </div>
        </div>
      </div>
      <details className="plain-section pit-nexus">
        <summary>Nexus queue information</summary>
      <Card>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Live queue data from{" "}
            <a className="underline" href="https://frc.nexus" target="_blank" rel="noreferrer">
              Nexus
            </a>
            . Ended events are unavailable.
          </p>
          <div className="filter-bar">
            <label>
              Nexus event key
              <Input
                value={nexusKey}
                onChange={(event) => setNexusKey(event.target.value.trim())}
                onBlur={() =>
                  void change((current) => ({
                    ...current,
                    nexusKeys: { ...current.nexusKeys, [current.eventKey]: nexusKey },
                  }))
                }
              />
            </label>
            <Button
              disabled={!network || loading || !/^[a-zA-Z0-9_-]{3,64}$/.test(nexusKey)}
              onClick={() => void refreshNexus()}
            >
              {loading ? "Loading queue…" : "Refresh queue"}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-amber-300">
              {error}
            </p>
          )}
          {cached ? (
            <div className="queue-announcement">
              <p>
                Now queuing: <b>{cached.nowQueuing ?? "Unavailable"}</b>
              </p>
              <h3>
                {queue
                  ? `${queue.label} (${queue.status ?? "Upcoming"})`
                  : `No upcoming queue entry for Team ${session.homeTeam}`}
              </h3>
              {queue?.times?.estimatedQueueTime && (
                <p>
                  {formatCountdown(queue.times.estimatedQueueTime, now)},{" "}
                  {queue.redTeams?.some(
                    (team) => String(team).replace(/^frc/, "") === String(session.homeTeam),
                  )
                    ? "Red"
                    : "Blue"}{" "}
                  bumpers
                </p>
              )}
              <small>
                Cached{" "}
                {cached.dataAsOfTime
                  ? new Date(
                      cached.dataAsOfTime < 10000000000 ? cached.dataAsOfTime * 1000 : cached.dataAsOfTime,
                    ).toLocaleString()
                  : "Timestamp unavailable"}
                . Refresh to confirm current status.
              </small>
            </div>
          ) : (
            <p className="empty">No Nexus data loaded.</p>
          )}
        </CardContent>
      </Card>
      </details>
    </div>
  );
}
