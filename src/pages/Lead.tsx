import OfflinePlanCard from "@/components/OfflinePlanCard";
import { useState } from "react";
import { Check, CloudDownload, Play, ScanLine, Share2, Square, Upload, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { eventReports, summarizeTeams } from "@/lib/analytics";
import { matchLabel } from "@/lib/tba";
import { mergeScannedReports, parseReports } from "@/lib/transfer";
import { applyEvent, applyPublishedSchedule, matchMatchesQueue, type Session } from "@/lib/model";
import { changeSession } from "@/lib/storage";
import { endQueuedMatch, leaveSharedQueue, publishCollectionMode, publishSharedSchedule, startQueuedMatch } from "@/lib/sync";
import type { ChangeSession } from "@/lib/use-session";
import type { EventSource } from "@/lib/use-event";

export default function Lead({
  session,
  change,
  source,
  network,
  saving,
  user,
  onServerContact,
  onOpenScan,
}: {
  session: Session;
  change: ChangeSession;
  source: EventSource;
  network: boolean;
  saving: boolean;
  user: string;
  onServerContact?: () => void;
  onOpenScan?: () => void;
}) {
  const [eventKey, setEventKey] = useState(session.eventKey === "demo" ? "2026joh" : session.eventKey);
  const [teams, setTeams] = useState("955, 749, 997, 2471, 1540, 2046");
  const [matchNumber, setMatchNumber] = useState("4");
  const [message, setMessage] = useState("");
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueMessage, setQueueMessage] = useState("");
  const [modeBusy, setModeBusy] = useState(false);
  const [modeMessage, setModeMessage] = useState("");
  const online = network && !session.offline;
  const numbers = teams
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  const valid =
    /^\d+$/.test(matchNumber) &&
    Number(matchNumber) > 0 &&
    numbers.length === 6 &&
    numbers.every((number) => Number.isInteger(number) && number > 0) &&
    new Set(numbers).size === 6;
  const reports = eventReports(session.reports, session.eventKey);
  const eventStats = summarizeTeams(reports, {
    eventTeams: session.events[session.eventKey]?.teams,
    schedule: session.schedule,
  });
  const lowObjectiveTeams = eventStats.filter((row) => row.matches < 2).map((row) => row.team);
  const missingPitTeams = eventStats.filter((row) => row.pit === 0).map((row) => row.team);
  const activeMatchObj = session.activeMatch
    ? session.schedule.find((item) => item.id === session.activeMatch!.matchId)
    : undefined;
  const activeAssignments = session.activeMatch
    ? Object.entries(session.activeMatch.assignments)
    : [];

  async function syncPublishedSchedule(targetSession?: Session): Promise<boolean> {
    if (!network) return false;
    setQueueBusy(true);
    setQueueMessage("");
    try {
      const latest = targetSession ?? (await changeSession((current) => current));
      const result = await publishSharedSchedule(latest);
      onServerContact?.();
      const saved = await change((current) => {
        const withSchedule = result.scheduleState
          ? applyPublishedSchedule(current, result.scheduleState)
          : current;
        return {
          ...withSchedule,
          queue: result.queue,
          activeMatch: result.activeMatch,
          lastSync: Date.now(),
        };
      });
      if (!saved) return false;
      setQueueMessage("Schedule published to shared queue.");
      return true;
    } catch (error) {
      setQueueMessage(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setQueueBusy(false);
    }
  }

  async function pushCollectionMode(targetOffline: boolean) {
    if (modeBusy) return;
    setModeBusy(true);
    setModeMessage("");
    const localAt = Date.now();
    await change((current) => ({
      ...current,
      offline: targetOffline,
      offlineUpdatedAt: localAt,
    }));
    if (!network) {
      setModeMessage("Switched locally. Connect to push this mode to scouts.");
      setModeBusy(false);
      return;
    }
    try {
      const pushed = await publishCollectionMode(targetOffline, user);
      onServerContact?.();
      await change((current) => ({
        ...current,
        offline: pushed.offline,
        offlineUpdatedAt: pushed.updatedAt,
        lastSync: Date.now(),
      }));
      setModeMessage(
        pushed.offline
          ? "Offline mode pushed. Connected scouts switch now; offline scouts update on next sync."
          : "Online mode pushed. Scouts return to live queue on next contact.",
      );
    } catch (error) {
      setModeMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setModeBusy(false);
    }
  }

  async function handleStartMatch() {
    if (!online || queueBusy) return;
    setQueueBusy(true);
    setQueueMessage("");
    try {
      const result = await startQueuedMatch({
        session,
        leadUid: user,
        leadName: session.name.trim() || "Lead",
      });
      onServerContact?.();
      await change((current) => {
        if (current.offline) return current;
        const withSchedule = result.scheduleState
          ? applyPublishedSchedule(current, result.scheduleState)
          : current;
        return {
          ...withSchedule,
          queue: result.queue,
          activeMatch: result.activeMatch,
          lastSync: Date.now(),
        };
      });
      const startedMatch = session.schedule.find((m) => m.id === result.activeMatch.matchId);
      setQueueMessage(`Started ${startedMatch ? matchLabel(startedMatch) : result.activeMatch.matchId}.`);
    } catch (error) {
      setQueueMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  async function handleEndMatch() {
    if (!online || queueBusy) return;
    setQueueBusy(true);
    setQueueMessage("");
    try {
      const result = await endQueuedMatch(session);
      onServerContact?.();
      await change((current) => {
        if (current.offline) return current;
        const withSchedule = result.scheduleState
          ? applyPublishedSchedule(current, result.scheduleState)
          : current;
        return {
          ...withSchedule,
          queue: result.queue,
          activeMatch: result.activeMatch,
          lastSync: Date.now(),
        };
      });
      setQueueMessage("Match ended. Queue advanced to next match.");
    } catch (error) {
      setQueueMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  async function handleRemoveScout(uid: string) {
    if (!online || queueBusy) return;
    setQueueBusy(true);
    setQueueMessage("");
    try {
      const result = await leaveSharedQueue(session, uid);
      onServerContact?.();
      await change((current) =>
        current.offline
          ? current
          : { ...current, queue: result.queue, activeMatch: result.activeMatch, lastSync: Date.now() },
      );
    } catch (error) {
      setQueueMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }
  async function importFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("Choose a JSON file smaller than 8 MB.");
      const reports = parseReports(JSON.parse(await file.text()), session.eventKey);
      let outcome = { added: 0, duplicates: 0, queued: 0, localOnly: 0 };
      const saved = await change((current) => {
        const result = mergeScannedReports(current, reports, { uid: user, isLead: true });
        outcome = result;
        return result.session;
      });
      if (saved) {
        setMessage(
          `Processed ${reports.length} reports: ${outcome.added} added (${outcome.queued} queued for sync), ${outcome.duplicates} existing kept.`,
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <div className="space-y-5">
      <div className="page-heading">
        <div>
          <h2>Lead desk</h2>
          <p>Event setup, shared queue, coverage, and data transfer.</p>
        </div>
        <span className="pill">
          {session.offline ? "Lead · offline collection" : network ? "Lead · online" : "Lead · no network"}
        </span>
      </div>
      <OfflinePlanCard session={session} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <CloudDownload size={19} />
              Event data
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block space-y-2">
              TBA event key
              <Input
                value={eventKey}
                placeholder="2026joh"
                onChange={(event) => setEventKey(event.target.value.toLowerCase().trim())}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  source.loading || saving || !network || !/^\d{4}[a-z0-9]+$/.test(eventKey)
                }
                onClick={async () => {
                  const ok = await source.refresh(eventKey);
                  if (ok && network) await syncPublishedSchedule();
                }}
              >
                {source.loading ? "Loading event…" : "Load event from TBA"}
              </Button>
              <Button
                variant="outline"
                disabled={saving || queueBusy || !network || !session.schedule.length}
                onClick={() => void syncPublishedSchedule(session)}
              >
                <Share2 size={15} />
                Publish schedule
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              Matches, teams, results, stream information, and official OPR are cached on this device and
              published to online scouts when connected.
            </p>
            {source.error && (
              <p className="text-amber-300" role="alert">
                {source.error}
              </p>
            )}
            <label className="block space-y-2">
              Use cached event
              <select
                className="field"
                value={session.eventKey}
                onChange={async (event) => {
                  const key = event.target.value;
                  const saved = await change((current) =>
                    current.events[key] ? applyEvent(current, current.events[key]) : current,
                  );
                  if (saved && network) await syncPublishedSchedule();
                }}
              >
                {[...new Set([session.eventKey, ...Object.keys(session.events)])].map((key) => (
                  <option key={key} value={key}>
                    {session.events[key]?.name ?? key}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-2">
              Your team
              <Input
                type="number"
                min={1}
                defaultValue={session.homeTeam}
                onBlur={(event) => {
                  const homeTeam = Number(event.target.value);
                  if (Number.isInteger(homeTeam) && homeTeam > 0)
                    void change((current) => ({ ...current, homeTeam }));
                }}
              />
            </label>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <Radio size={19} />
              Collection mode
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className={`mode-panel ${session.offline ? "offline" : ""}`}>
              <span className="status-dot" />
              <strong>{session.offline ? "Offline collection" : "Online collection"}</strong>
              <p>
                {session.offline
                  ? "Rely on the local schedule without live queue or auto-start. Background sync, TBA refreshes, and Pit display still work when connected."
                  : "Live queue, continuous sync, and API refreshes active when connected."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={saving || modeBusy}
                onClick={() => void pushCollectionMode(!session.offline)}
              >
                {modeBusy
                  ? "Updating mode…"
                  : session.offline
                    ? network
                      ? "Push online mode to everyone"
                      : "Switch to online collection"
                    : network
                      ? "Push offline mode to everyone"
                      : "Switch to offline collection"}
              </Button>
              {network && (
                <Button
                  variant="ghost"
                  disabled={saving || modeBusy}
                  onClick={() => void pushCollectionMode(session.offline)}
                >
                  Re-push current mode
                </Button>
              )}
            </div>
            {modeMessage && (
              <p role="status" className="notice">
                {modeMessage}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Schedule & coverage</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="block max-w-md space-y-2">
            Next match for the queue
            <select
              className="field"
              value={session.preferredMatchId ?? ""}
              onChange={async (event) => {
                const preferredMatchId = event.target.value || undefined;
                const saved = await change((current) => ({ ...current, preferredMatchId }));
                if (saved && network) await syncPublishedSchedule();
              }}
            >
              <option value="">First upcoming match</option>
              {session.schedule.map((match) => (
                <option key={match.id} value={match.id}>
                  {matchLabel(match)}
                </option>
              ))}
            </select>
          </label>
          {eventStats.length > 0 && (
            <div className="report space-y-1 text-xs text-muted-foreground">
              <p>
                <strong className="text-foreground">&lt;2 objective matches ({lowObjectiveTeams.length}):</strong>{" "}
                {lowObjectiveTeams.length ? lowObjectiveTeams.slice(0, 18).join(", ") : "None"}
                {lowObjectiveTeams.length > 18 ? ` +${lowObjectiveTeams.length - 18} more` : ""}
              </p>
              <p>
                <strong className="text-foreground">Missing pit ({missingPitTeams.length}):</strong>{" "}
                {missingPitTeams.length ? missingPitTeams.slice(0, 18).join(", ") : "None"}
                {missingPitTeams.length > 18 ? ` +${missingPitTeams.length - 18} more` : ""}
              </p>
            </div>
          )}
          <div className="queue-list">
            {session.schedule.map((match) => (
              <div
                key={match.id}
                className={`queue-row ${session.preferredMatchId === match.id ? "selected" : ""}`}
              >
                <strong>{matchLabel(match)}</strong>
                <div className="coverage-teams">
                  {match.teams.map((team, index) => {
                    const entries = reports.filter(
                      (report) => report.matchId === match.id && report.team === team,
                    );
                    return (
                      <span key={`${index}-${team}`} className={index < 3 ? "red-team" : "blue-team"}>
                        {team}
                        <small>
                          {entries.some((report) => report.mode === "objective") ? <Check size={12} /> : "–"}{" "}
                          O ·{" "}
                          {entries.some((report) => report.mode === "subjective") ? <Check size={12} /> : "–"}{" "}
                          S
                        </small>
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <details className="report">
            <summary>Add a match manually</summary>
            <div className="form-grid mt-4">
              <label>
                Match number
                <Input
                  aria-label="Match number"
                  value={matchNumber}
                  onChange={(event) => setMatchNumber(event.target.value)}
                />
              </label>
              <label>
                Red 1–3, Blue 1–3
                <Input
                  aria-label="Six teams"
                  value={teams}
                  onChange={(event) => setTeams(event.target.value)}
                />
              </label>
            </div>
            <Button
              className="mt-4"
              disabled={
                saving ||
                !valid ||
                session.schedule.some(
                  (match) => (match.level ?? "qm") === "qm" && match.number === Number(matchNumber),
                )
              }
              onClick={async () => {
                const saved = await change((current) =>
                  current.schedule.some(
                    (match) => (match.level ?? "qm") === "qm" && match.number === Number(matchNumber),
                  )
                    ? current
                    : {
                        ...current,
                        schedule: [
                          ...current.schedule,
                          {
                            id: `${current.eventKey}_qm${matchNumber}`,
                            number: Number(matchNumber),
                            teams: numbers,
                            level: "qm",
                            manual: true,
                          },
                        ].sort((a, b) => a.number - b.number),
                      },
                );
                if (saved && network) await syncPublishedSchedule();
              }}
            >
              {network ? "Add & publish match" : "Add match locally"}
            </Button>
          </details>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <Upload size={19} />
            Import scouting reports
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Accepts QR report codes, V3 JSON backups, and V2 Firebase JSON exports. V2 records without an
            event key use the currently selected event.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {onOpenScan && (
              <Button variant="outline" disabled={saving} onClick={onOpenScan}>
                <ScanLine size={16} />
                Scan QR reports
              </Button>
            )}
            <Input
              type="file"
              accept="application/json,.json"
              aria-label="Import JSON reports"
              disabled={saving}
              className="flex-1 min-w-[220px]"
              onChange={(event) => {
                void importFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
          {message && (
            <p role="status" className="notice">
              {message}
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3">
          <CardTitle>Live queue & match control</CardTitle>
          <span className="pill">{session.queue.length} queued</span>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {session.activeMatch ? (
              <Button
                variant="destructive"
                disabled={!online || saving || queueBusy}
                onClick={() => void handleEndMatch()}
              >
                <Square size={15} />
                End {activeMatchObj ? matchLabel(activeMatchObj) : session.activeMatch.matchId}
              </Button>
            ) : (
              <Button
                disabled={!online || saving || queueBusy || !session.queue.length}
                onClick={() => void handleStartMatch()}
              >
                <Play size={15} />
                Start match ({session.queue.filter(([, , m]) => m === session.queue[0]?.[2]).length} scouts)
              </Button>
            )}
          </div>
          {queueMessage && (
            <p role="status" className="notice">
              {queueMessage}
            </p>
          )}
          {session.activeMatch && (
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-wider text-emerald-300">
                Active match · {activeMatchObj ? matchLabel(activeMatchObj) : session.activeMatch.matchId}
              </p>
              <ul className="space-y-2">
                {activeAssignments.map(([uid, info]) => (
                  <li key={uid} className="report flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <strong>{info.name}</strong>{" "}
                      <small className="font-mono text-muted-foreground" title={uid}>
                        ({uid.slice(0, 8)})
                      </small>
                    </div>
                    <span className="text-sm">
                      Team <b>{info.team}</b> ·{" "}
                      <span className={info.mode === "subjective" ? "text-amber-300" : "text-sky-300"}>
                        {info.mode === "subjective" ? "Subjective" : "Objective"}
                      </span>{" "}

                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="report flex flex-wrap justify-between gap-3">
            <strong>{session.name || "Unnamed scout"} · this device</strong>
            <span>
              {session.draft ? `Scouting ${session.draft.team}` : "Available"} · {session.outbox.length}{" "}
              pending ·{" "}
              {session.lastSync
                ? `last synced ${new Date(session.lastSync).toLocaleTimeString()}`
                : "never synced"}
            </span>
          </div>
          {session.queue.length ? (
            <ul className="space-y-2">
              {session.queue.map(([uid, scoutName, queuedMatchKey, queuedTeam, entryMode, entryOptIn], index) => {
                const queuedMatch = session.schedule.find((item) =>
                  matchMatchesQueue(item, queuedMatchKey),
                );
                const resolvedMode = entryMode ?? "objective";
                return (
                  <li
                    key={`${uid}-${queuedMatchKey}-${queuedTeam}-${index}`}
                    className="report flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <span className="text-xs font-mono text-muted-foreground mr-2">
                        #{index + 1}
                      </span>
                      <strong>{scoutName}</strong>{" "}
                      <small className="font-mono text-muted-foreground" title={uid}>
                        ({uid.slice(0, 8)})
                      </small>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`pill ${
                          resolvedMode === "subjective"
                            ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
                            : "border-sky-500/40 text-sky-300"
                        }`}
                      >
                        {resolvedMode === "subjective" ? "Subjective" : "Objective"}
                      </span>
                      {resolvedMode === "objective" && entryOptIn && (
                        <span className="pill">Subj OK</span>
                      )}
                      <span className="text-sm">
                        {queuedMatch ? matchLabel(queuedMatch) : queuedMatchKey} · Team{" "}
                        <b>{queuedTeam}</b>
                      </span>
                      {online && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={queueBusy || saving}
                          onClick={() => void handleRemoveScout(uid)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty">No scouts currently in the queue.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
