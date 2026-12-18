import { useModal } from "@/lib/use-modal";
import { Maximize, Minimize } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import MatchCard from "@/components/MatchCard";
import { buildStreamUrl, youtubeVideoId, played } from "@/lib/tba";
import { formatCountdown } from "@/lib/nexus";
import type { Session } from "@/lib/model";

export default function PitDisplay({
  session,
  network,
}: {
  session: Session;
  network: boolean;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const displayRef = useModal(fullscreen, () => void toggleFullscreen());
  const matchesRef = useRef<HTMLDivElement>(null);
  const cardSize = useRef({ width: 0, height: 0 });
  const [matchCount, setMatchCount] = useState(5);
  const [now, setNow] = useState(Date.now());
  const [stream, setStream] = useState(false);
  const [webcastIndex, setWebcastIndex] = useState(0);
  const [customStream, setCustomStream] = useState(false);
  const [youtubeLink, setYoutubeLink] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { setStream(false); setCustomStream(false); setWebcastIndex(0); }, [session.eventKey]);
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === displayRef.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  async function toggleFullscreen() {
    if (fullscreen) {
      if (document.fullscreenElement === displayRef.current) await document.exitFullscreen();
      setFullscreen(false);
      return;
    }
    try {
      await displayRef.current?.requestFullscreen();
    } catch {
      // Embedded browsers may refuse native fullscreen; keep the monitor usable.
      setFullscreen(true);
    }
  }
  const cached = session.nexus[session.eventKey];
  const queue = cached?.matches.find(
    (match) =>
      [...(match.redTeams ?? []), ...(match.blueTeams ?? [])].some(
        (team) => String(team).replace(/^frc/, "") === String(session.homeTeam),
      ) && !/played|complete/i.test(match.status ?? ""),
  );
  const webcasts = session.events[session.eventKey]?.webcasts ?? [];
  const useCustomStream = customStream || webcasts.length === 0;
  const webcast = webcasts[webcastIndex];
  const customId = youtubeVideoId(youtubeLink);
  const streamUrl = buildStreamUrl(useCustomStream ? customId ? { type: "youtube", channel: customId } : undefined : webcast);
  const upcomingIndex = session.schedule.findIndex((match) => !played(match));
  const nextIndex = upcomingIndex < 0 ? session.schedule.length - 1 : upcomingIndex;
  // Keep the next match and its successors visible; history uses any spare rows.
  const nearbyStart = Math.max(0, Math.min(nextIndex - Math.max(0, matchCount - 3), session.schedule.length - matchCount));
  const nearby = session.schedule.slice(nearbyStart, nearbyStart + matchCount);
  useLayoutEffect(() => {
    const sidebar = matchesRef.current;
    if (!sidebar) return;
    const fit = () => {
      const width = sidebar.clientWidth;
      if (width !== cardSize.current.width) cardSize.current = { width, height: 0 };
      const cards = [...sidebar.querySelectorAll<HTMLElement>(".match-card")];
      cardSize.current.height = Math.max(cardSize.current.height, ...cards.map(card => card.offsetHeight));
      if (!cards.length) return;
      const gap = parseFloat(getComputedStyle(sidebar).gap) || 0;
      const heading = sidebar.querySelector("h3")?.offsetHeight ?? 0;
      const rows = Math.floor((sidebar.clientHeight - heading) / (cardSize.current.height + gap));
      setMatchCount(Math.max(1, Math.min(5, rows)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(sidebar);
    return () => observer.disconnect();
  }, [matchCount, session.schedule, nextIndex]);
  const nextHome = session.schedule.find((match) => match.teams.includes(session.homeTeam) && !played(match));
  return (
    <div ref={displayRef} className={`pit-display${fullscreen ? " is-fullscreen" : ""}`} role={fullscreen ? "dialog" : undefined} aria-modal={fullscreen || undefined} aria-label={fullscreen ? "Pit display" : undefined}>
      <div className="pit-display-header">
        <h2>Team {session.homeTeam}<time>{new Date(now).toLocaleTimeString()}</time></h2>
        <Button
          variant={fullscreen ? "ghost" : "outline"}
          size={fullscreen ? "icon" : "default"}
          className={fullscreen ? "pit-fullscreen-exit" : undefined}
          aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
          title={fullscreen ? "Exit fullscreen (Esc)" : "Fullscreen"}
          onClick={() => void toggleFullscreen()}
        >
          {fullscreen ? <Minimize /> : <><Maximize />Fullscreen</>}
        </Button>
      </div>
      <div className="pit-display-grid">
        <div ref={matchesRef} className="pit-matches">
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
                    : useCustomStream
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
                  value={useCustomStream ? "custom" : webcastIndex}
                  onChange={(event) => {
                    setCustomStream(event.target.value === "custom");
                    if (event.target.value !== "custom") setWebcastIndex(Number(event.target.value));
                    setStream(false);
                  }}
                >
                  {webcasts.map((webcast, index) => (
                    <option key={index} value={index}>
                      {webcast.type === "youtube" ? "YouTube" : webcast.type} {index + 1}
                    </option>
                  ))}
                  <option value="custom">Use a YouTube link</option>
                </select>
              </label>
              {useCustomStream && <label>YouTube link
                <Input className="mt-2" type="url" placeholder="https://www.youtube.com/watch?v=…" value={youtubeLink} onChange={e => { setYoutubeLink(e.target.value); setStream(false); }} />
              </label>}
              {useCustomStream && youtubeLink.trim() && !customId && (
                <p role="alert">Use a YouTube video or live-stream link.</p>
              )}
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
                .
              </small>
            </div>
          ) : (
            <p className="empty">Live queue times haven’t been shared by lead yet.</p>
          )}
        </CardContent>
      </Card>
      </details>
    </div>
  );
}
