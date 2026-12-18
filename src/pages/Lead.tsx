import OfflinePlanCard from "@/components/OfflinePlanCard";
import { useState } from "react";
import { Check, CloudDownload, Play, ScanLine, Share2, Square, Radio, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { eventReports, summarizeTeams } from "@/lib/analytics";
import { compareMatches, matchLabel } from "@/lib/tba";
import { mergeScannedReports, parseReports } from "@/lib/transfer";
import { applyEvent, applyPublishedSchedule, formatPersonName, matchMatchesQueue, type Session } from "@/lib/model";
import { changeSession } from "@/lib/storage";
import { applyCollectionMode, endQueuedMatch, leaveSharedQueue, publishCollectionMode, publishSharedSchedule, startQueuedMatch } from "@/lib/sync";
import type { ChangeSession } from "@/lib/use-session";
import type { IntegrationKeySource } from "@/lib/use-integration-keys";
import type { NexusSource } from "@/lib/use-nexus";
import type { EventSource } from "@/lib/use-event";

export default function Lead({
  session,
  change,
  source,
  nexusSource,
  integrationKeys,
  network,
  saving,
  user,
  onServerContact,
  onOpenScan,
}: {
  session: Session;
  change: ChangeSession;
  source: EventSource;
  nexusSource: NexusSource;
  integrationKeys: IntegrationKeySource;
  network: boolean;
  saving: boolean;
  user: string;
  onServerContact?: () => void;
  onOpenScan?: () => void;
}) {
  const [eventKey, setEventKey] = useState(session.eventKey === "demo" ? "2026joh" : session.eventKey);
  const [teams, setTeams] = useState("");
  const [matchNumber, setMatchNumber] = useState(String(Math.max(0, ...session.schedule.filter(m => (m.level ?? "qm") === "qm").map(m => m.number)) + 1));
  const [message, setMessage] = useState("");
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueMessage, setQueueMessage] = useState("");
  const [queueHelp, setQueueHelp] = useState(false);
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
    if (!network) {
      await change(current => ({ ...current, offline: targetOffline, offlineUpdatedAt: Date.now() }));
      setModeMessage("Switched locally. Connect to push this mode to scouts.");
      setModeBusy(false);
      return;
    }
    try {
      const pushed = await publishCollectionMode(targetOffline, user);
      onServerContact?.();
      await change((current) => ({
        ...applyCollectionMode(current, pushed),
        lastSync: Date.now(),
      }));
      setModeMessage(
        pushed.offline
          ? "Offline mode pushed. Connected scouts switch now; offline scouts update on next sync."
          : "Online mode published. Connected scouts return to the live queue immediately.",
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
          `Processed ${reports.length} report${reports.length === 1 ? "" : "s"}: ${outcome.added} added (${outcome.queued} queued for sync), ${outcome.duplicates} existing kept.`,
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <div className="space-y-5">
      <div className="page-heading">
        <h2>Lead desk</h2>
        <span className="pill">
          {session.offline ? "Offline" : network ? "Online" : "No network"}
        </span>
      </div>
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
                  ? "Use saved stations and schedule. Reports upload when a connection is available."
                  : "Assign from the live queue while connected."}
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
                Active: {activeMatchObj ? matchLabel(activeMatchObj) : session.activeMatch.matchId}
              </p>
              <ul className="space-y-2">
                {activeAssignments.map(([uid, info]) => (
                  <li key={uid} className="report flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <strong>{formatPersonName(info.name)}</strong>{" "}
                    </div>
                    <span className="text-sm">
                      {reports.some(r => r.ownerUid === uid && r.matchId === session.activeMatch?.matchId && r.mode === (info.mode ?? "objective") && r.submittedAt >= session.activeMatch.startedAt) ? "Submitted" : "Scouting"} Team <b>{info.team}</b>{" "}
                      <span className={info.mode === "subjective" ? "text-amber-300" : "text-sky-300"}>
                        ({info.mode === "subjective" ? "Subjective" : "Objective"})
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="device-sync-line">
            <strong>{formatPersonName(session.name) || "This device"}</strong>
            <span>
              {session.draft ? `Scouting ${session.draft.team}` : "Available"}, {session.outbox.length}{" "}
              pending,{" "}
              {session.lastSync
                ? `synced ${new Date(session.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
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
                      <strong>{formatPersonName(scoutName)}</strong>{" "}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-xs ${
                          resolvedMode === "subjective"
                            ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
                            : "border-sky-500/40 text-sky-300"
                        }`}
                      >
                        {resolvedMode === "subjective" ? "Subjective" : "Objective"}
                      </span>
                      {resolvedMode === "objective" && entryOptIn && (
                        <span className="text-xs text-muted-foreground">Subjective available</span>
                      )}
                      <span className="text-sm">
                        {queuedMatch ? matchLabel(queuedMatch) : queuedMatchKey}, Team{" "}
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
      <OfflinePlanCard session={session} />
      <details className="plain-section event-setup" open={!session.schedule.length}>
        <summary>Event setup</summary>
        <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <CloudDownload size={19} />
              Event data
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {integrationKeys.error && <div role="alert" className="text-sm text-amber-300">
              <p>{integrationKeys.error}</p>
              <Button variant="outline" onClick={integrationKeys.retry}>Retry sharing keys</Button>
            </div>}
            {integrationKeys.pending && !integrationKeys.error && <p role="status" className="text-sm text-muted-foreground">Keys saved locally. Waiting to share with leads.</p>}
            <label className="block space-y-2">
              TBA API key
              <Input type="password" autoComplete="off" key={`tba-${session.tbaApiKey ?? ""}`} defaultValue={session.tbaApiKey ?? ""}
                placeholder={source.hasApiKey ? "Connected" : "Connect The Blue Alliance"}
                onBlur={event => void integrationKeys.save("tbaApiKey", event.target.value)} />
              <small className="block text-muted-foreground">Create a Read API key in your <a className="underline" href="https://www.thebluealliance.com/account" target="_blank" rel="noreferrer">TBA account</a>. Shared privately between leads; scouts use published data.</small>
            </label>
            <section className="space-y-3 border-t pt-3" aria-labelledby="pit-queue-heading">
              <div className="flex items-center gap-1">
                <h3 id="pit-queue-heading">Pit queue</h3>
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9"
                  aria-label="About pit queue" aria-expanded={queueHelp} aria-controls="pit-queue-help"
                  onClick={() => setQueueHelp(open => !open)}><Info size={16} /></Button>
              </div>
              {queueHelp && <p id="pit-queue-help" className="text-sm text-muted-foreground">
                Optional live queue times from <a className="underline" href="https://frc.nexus/en/api" target="_blank" rel="noreferrer">Nexus</a>.
                Keep lead open to share updates every minute. Keys are shared only with leads.
              </p>}
              <label className="block space-y-2">Nexus API key
                <Input type="password" autoComplete="off" key={`nexus-${session.nexusApiKey ?? ""}`} defaultValue={session.nexusApiKey ?? ""}
                  placeholder={nexusSource.hasApiKey ? "Configured" : "Nexus key"}
                  onBlur={event => void integrationKeys.save("nexusApiKey", event.target.value)} />
              </label>
              <label className="block space-y-2">Nexus event key
                <Input defaultValue={session.nexusKeys[session.eventKey] ?? session.eventKey}
                  onBlur={event => void change(current => ({ ...current, nexusKeys: { ...current.nexusKeys, [current.eventKey]: event.target.value.trim() } }))} />
              </label>
              <Button variant="outline" disabled={!network || !nexusSource.hasApiKey || nexusSource.loading || session.eventKey === "demo"} onClick={() => void nexusSource.refresh()}>
                {nexusSource.loading ? "Refreshing queue…" : "Refresh pit queue"}
              </Button>
              {nexusSource.error && <p role="alert">{nexusSource.error}</p>}
            </section>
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
                  source.loading || saving || !network || !source.hasApiKey || !/^\d{4}[a-z0-9]+$/.test(eventKey)
                }
                onClick={async () => {
                  const ok = await source.refresh(eventKey);
                  if (ok && network) await syncPublishedSchedule();
                }}
              >
                {source.loading ? "Loading event…" : "Load & publish event"}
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
            {queueMessage && <p role="status" className="text-sm">{queueMessage}</p>}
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

        </div>
      </details>
      <Card className="coverage-section">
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
                          {entries.some((report) => report.mode === "objective") ? <Check size={12} /> : "–"} O /{" "}
                          {entries.some((report) => report.mode === "subjective") ? <Check size={12} /> : "–"} S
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
                const saved = await change((current) => {
                  if (current.schedule.some(match => (match.level ?? "qm") === "qm" && match.number === Number(matchNumber))) return current;
                  const schedule = [...current.schedule, {
                    id: `${current.eventKey}_qm${matchNumber}`,
                    number: Number(matchNumber), teams: numbers, level: "qm", manual: true,
                  }].sort(compareMatches);
                  const event = current.events[current.eventKey];
                  return { ...current, schedule, events: event ? {
                    ...current.events, [current.eventKey]: { ...event, matches: schedule },
                  } : current.events };
                });
                if (saved) {
                  setMatchNumber(String(Number(matchNumber) + 1));
                  setTeams("");
                  if (network) await syncPublishedSchedule();
                }
              }}
            >
              {network ? "Add & publish match" : "Add match locally"}
            </Button>
          </details>
        </CardContent>
      </Card>
      <details className="plain-section">
        <summary>Import scouting reports</summary>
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
      </details>

    </div>
  );
}
