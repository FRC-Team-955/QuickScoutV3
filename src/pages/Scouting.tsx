import { useEffect, useState } from "react";
import { ArrowRight, Check, Play, ShieldCheck, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import ReportForm, { type ValueUpdate } from "@/components/ReportForm";
import { applyPublishedSchedule, assignQueueSlots, pickOfflineMatch, stationLabel, suggestTeam, submitDraft, matchMatchesQueue, type Mode, type QueueMode, type Session } from "@/lib/model";
import { endQueuedMatch, joinSharedQueue, leaveSharedQueue, registerOfflineStation, startQueuedMatch, updateQueueSubjectivePreference } from "@/lib/sync";
import { matchLabel, played } from "@/lib/tba";
import { languages } from "@/lib/translations";
import type { ChangeSession } from "@/lib/use-session";

export default function Scouting({
  session,
  change,
  saving,
  pit = false,
  user,
  isLead = false,
  network,
  onServerContact,
}: {
  session: Session;
  change: ChangeSession;
  saving: boolean;
  pit?: boolean;
  user: string;
  isLead?: boolean;
  network: boolean;
  onServerContact?: () => void;
}) {
  const [mode, setMode] = useState<Exclude<Mode, "pit">>(session.preferredMode ?? "objective");
  const initialOfflinePick = pickOfflineMatch(session, session.preferredMode ?? "objective", user);
  const [matchId, setMatchId] = useState(initialOfflinePick.match?.id ?? "");
  const [manualMatchPicked, setManualMatchPicked] = useState(false);
  const [team, setTeam] = useState("");
  const [override, setOverride] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualTeamInput, setManualTeamInput] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [cancel, setCancel] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState("");
  const [values, setValues] = useState(session.draft?.values ?? {});
  const draft = session.draft;
  const onlineQueueMode = !pit && network && !session.offline;
  const offlinePlan = session.offlinePlans?.[session.eventKey];
  const plannedStation = offlinePlan?.assignments[user];
  useEffect(() => {
    if (pit || isLead || !network || !offlinePlan || plannedStation || !session.name.trim()) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function register() {
      try {
        const published = await registerOfflineStation(session, user);
        if (cancelled) return;
        const saved = await change((current) => current.eventKey === published.eventKey
          ? applyPublishedSchedule(current, published) : current);
        if (!saved) throw new Error("Could not save your fallback station locally.");
        if (!cancelled) setQueueError("");
      } catch (error) {
        if (cancelled) return;
        setQueueError(error instanceof Error ? error.message : String(error));
        retry = setTimeout(() => void register(), 30000);
      }
    }
    void register();
    return () => { cancelled = true; clearTimeout(retry); };
  }, [pit, isLead, network, user, session.eventKey, session.name, session.allowSubjective, offlinePlan?.id, !!plannedStation, change]);
  useEffect(() => {
    if (session.preferredMode) setMode(session.preferredMode);
  }, [session.preferredMode]);
  useEffect(() => {
    if (!pit && !onlineQueueMode && plannedStation) setMode(plannedStation.mode);
  }, [pit, onlineQueueMode, session.eventKey, plannedStation?.mode, plannedStation?.station]);
  useEffect(() => {
    setValues(draft?.values ?? {});
    setCancel(false);
    if (!draft) setManualMatchPicked(false);
  }, [draft?.id]);
  useEffect(() => {
    if (pit || onlineQueueMode || manualMatchPicked) return;
    const picked = pickOfflineMatch(session, mode, user).match?.id ?? "";
    if (picked && picked !== matchId) {
      setMatchId(picked);
      setOverride("");
    }
  }, [pit, onlineQueueMode, manualMatchPicked, session.eventKey, session.schedule, session.reports, session.preferredMatchId, mode, user]);
  useEffect(() => {
    if (session.preferredMatchId && onlineQueueMode) {
      setMatchId(session.preferredMatchId);
      setOverride("");
    }
  }, [session.preferredMatchId, onlineQueueMode]);
  useEffect(() => {
    if (!session.schedule.some((match) => match.id === matchId)) {
      setMatchId(pickOfflineMatch(session, mode, user).match?.id ?? session.schedule[0]?.id ?? "");
      setOverride("");
    }
  }, [session.eventKey, session.schedule, matchId, mode, user]);

  function update(key: string, value: ValueUpdate) {
    setValues((current) => ({
      ...current,
      [key]: typeof value === "function" ? value(current[key] ?? "") : value,
    }));
    void change((current) =>
      current.draft?.id === draft?.id && current.draft
        ? {
            ...current,
            draft: {
              ...current.draft,
              values: {
                ...current.draft.values,
                [key]:
                  typeof value === "function"
                    ? value(current.draft.values[key] ?? "")
                    : value,
              },
            },
          }
        : current,
    );
  }
  async function applyQueueResult(result: {
    queue: Session["queue"];
    activeMatch: Session["activeMatch"];
    scheduleState: Parameters<typeof applyPublishedSchedule>[1] | null;
  }) {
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
  }

  async function handleJoinQueue() {
    if (queueBusy || !onlineQueueMode) return;
    setSubmittedId(null);
    setQueueError("");
    if (!session.name.trim()) {
      setQueueError("A scout name is required.");
      return;
    }
    setQueueBusy(true);
    try {
      const result = await joinSharedQueue(session, user, !!session.allowSubjective);
      await applyQueueResult(result);
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  async function handleToggleSubjective(nextAllow: boolean) {
    setQueueError("");
    await change((current) => ({ ...current, allowSubjective: nextAllow }));
    if (!onlineQueueMode || !myQueueEntry || queueBusy) return;
    setQueueBusy(true);
    try {
      const result = await updateQueueSubjectivePreference(session, user, nextAllow);
      await applyQueueResult(result);
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  async function handleLeaveQueue() {
    if (queueBusy || !onlineQueueMode) return;
    setQueueBusy(true);
    setQueueError("");
    try {
      const result = await leaveSharedQueue(session, user);
      await applyQueueResult(result);
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  async function handleLeadStartMatch() {
    if (queueBusy || !isLead || !onlineQueueMode) return;
    setQueueBusy(true);
    setQueueError("");
    try {
      const result = await startQueuedMatch({
        session,
        leadUid: user,
        leadName: session.name.trim() || "Lead",
      });
      await applyQueueResult(result);
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  async function handleLeadEndMatch() {
    if (queueBusy || !isLead || !onlineQueueMode) return;
    setQueueBusy(true);
    setQueueError("");
    try {
      const result = await endQueuedMatch(session);
      await applyQueueResult(result);
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : String(error));
    } finally {
      setQueueBusy(false);
    }
  }

  function startManualDraft() {
    setSubmittedId(null);
    setQueueError("");
    const chosenTeam =
      override === "custom" || !match?.teams.length
        ? Number(manualTeamInput)
        : Number(override);
    if (!session.name.trim()) {
      setQueueError("A scout name is required.");
      return;
    }
    if (!Number.isInteger(chosenTeam) || chosenTeam < 1) {
      setQueueError("Choose or enter a valid team number.");
      return;
    }
    const targetMatchId = match?.id ?? (matchId || null);
    void change((current) => {
      if (current.draft) return current;
      return {
        ...current,
        draft: {
          id: crypto.randomUUID(),
          mode,
          eventKey: current.eventKey,
          matchId: targetMatchId,
          team: chosenTeam,
          ownerUid: user,
          values: {},
        },
      };
    }).then((saved) => {
      if (saved && myQueueEntry && onlineQueueMode) {
        void handleLeaveQueue();
      }
    });
  }

  function ready(selectedTeam = team) {
    setSubmittedId(null);
    setQueueError("");
    void change((current) => {
      if (current.draft) return current;
      const match = current.schedule.find((match) => match.id === matchId);
      const assigned = pit
        ? Number(selectedTeam)
        : override
          ? Number(override)
          : match
            ? suggestTeam(current, match, mode, user, !onlineQueueMode)
            : null;
      if (
        !current.name.trim() ||
        !assigned ||
        !Number.isInteger(assigned) ||
        assigned < 1
      )
        throw new Error("A scout name and valid team are required.");
      if (!pit && (!match || !match.teams.includes(assigned)))
        throw new Error("Choose a team from this match.");
      return {
        ...current,
        draft: {
          id: crypto.randomUUID(),
          mode: pit ? "pit" : mode,
          eventKey: current.eventKey,
          matchId: pit ? null : matchId,
          team: assigned,
          ownerUid: user,
          values: {},
        },
      };
    });
  }

  if (draft) {
    const editingReport = session.reports.find((report) => report.id === draft.id);
    const isEditing = !!editingReport;
    const returnHash = draft.returnTo;
    return (
      <div className="space-y-5">
        <div className="scout-banner">
          <div>
            <p className="eyebrow">
              {isEditing ? `Editing ${editingReport.scoutName}'s report · ` : ""}
              {draft.mode} ·{" "}
              {draft.matchId
                ? matchLabel(
                    session.schedule.find(
                      (match) => match.id === draft.matchId,
                    ) ?? {
                      id: draft.matchId,
                      number: 0,
                      teams: [],
                      label: draft.matchId,
                    },
                  )
                : "Pit interview"}
            </p>
            <h2>
              {isEditing ? "Edit" : "Scout"} Team <span>{draft.team}</span>
            </h2>
          </div>
          <span className="save-badge">
            <ShieldCheck size={16} />
            {saving ? "Saving…" : isEditing ? "Editing saved report" : "Draft saved locally"}
          </span>
        </div>
        {(draft.eventKey ?? "demo") !== session.eventKey && (
          <p className="notice">
            This draft belongs to {draft.eventKey ?? "demo"}. Its event stays
            attached when saved.
          </p>
        )}
        <Card>
          <CardContent className="pt-6">
            {isEditing && (
              <div className="form-grid mb-6 pb-6 border-b border-border">
                <label className="block space-y-2">
                  Team number
                  <Input
                    type="number"
                    min={1}
                    value={draft.team}
                    onChange={(event) => {
                      const nextTeam = Number(event.target.value);
                      if (!Number.isInteger(nextTeam) || nextTeam < 1) return;
                      void change((current) =>
                        current.draft?.id === draft.id
                          ? { ...current, draft: { ...current.draft, team: nextTeam } }
                          : current,
                      );
                    }}
                  />
                </label>
                {draft.mode !== "pit" && (
                  <label className="block space-y-2">
                    Match
                    <select
                      className="field"
                      value={draft.matchId ?? ""}
                      onChange={(event) => {
                        const nextMatchId = event.target.value || null;
                        void change((current) =>
                          current.draft?.id === draft.id
                            ? { ...current, draft: { ...current.draft, matchId: nextMatchId } }
                            : current,
                        );
                      }}
                    >
                      {!session.schedule.some((m) => m.id === draft.matchId) && draft.matchId && (
                        <option value={draft.matchId}>{draft.matchId}</option>
                      )}
                      {session.schedule.map((item) => (
                        <option key={item.id} value={item.id}>
                          {matchLabel(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
            {draft.mode === "pit" && (
              <label className="block mb-6 max-w-xs">
                Language
                <select
                  className="field mt-2"
                  value={session.language}
                  onChange={(event) => {
                    const language = event.target.value;
                    void change((current) => ({ ...current, language }));
                  }}
                >
                  {Object.entries(languages).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ReportForm
              draft={{ ...draft, values }}
              update={update}
              language={session.language}
            />
            <div className="form-actions">
              <Button
                size="lg"
                disabled={saving}
                onClick={() => {
                  void change((current) => {
                    if (current.draft?.id !== draft.id)
                      throw new Error("This draft is no longer active.");
                    return submitDraft({
                      ...current,
                      draft: { ...current.draft, values },
                    });
                  }).then((saved) => {
                    if (saved) {
                      if (returnHash) {
                        window.location.hash = returnHash;
                      } else {
                        setSubmittedId(draft.id);
                      }
                    }
                  });
                }}
              >
                <Check />
                {isEditing
                  ? "Save changes"
                  : network && !session.offline
                    ? "Submit report"
                    : "Save report for upload"}
              </Button>
              <Button
                variant="outline"
                disabled={saving}
                onClick={() => {
                  if (cancel)
                    void change((current) =>
                      current.draft?.id === draft.id
                        ? { ...current, draft: null }
                        : current,
                    ).then((saved) => {
                      if (saved && returnHash) window.location.hash = returnHash;
                    });
                  else setCancel(true);
                }}
              >
                <X />
                {cancel
                  ? isEditing
                    ? "Confirm cancel edit"
                    : "Confirm discard draft"
                  : isEditing
                    ? "Cancel edit"
                    : "Discard draft"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const offlinePick = !pit && !onlineQueueMode ? pickOfflineMatch(session, mode, user) : null;
  const match = session.schedule.find((match) => match.id === matchId);
  const suggested = match ? suggestTeam(session, match, mode, user, !onlineQueueMode) : null;
  const myQueueIndex = !pit
    ? session.queue.findIndex(([entryUid]) => entryUid === user)
    : -1;
  const myQueueEntry = myQueueIndex >= 0 ? session.queue[myQueueIndex] : undefined;
  const myQueueMode: QueueMode = myQueueEntry?.[4] ?? "objective";
  const myQueuedMatch = myQueueEntry
    ? session.schedule.find((item) => matchMatchesQueue(item, myQueueEntry[2]))
    : undefined;
  const mySlotIndex =
    myQueueEntry && myQueuedMatch ? myQueuedMatch.teams.indexOf(myQueueEntry[3]) : -1;
  const allowSubjective = !!session.allowSubjective;
  const previewEntry =
    onlineQueueMode && !myQueueEntry && session.schedule.length
      ? assignQueueSlots(
          [
            ...session.queue.map(([uid, name, , , entryMode, entryOptIn]) => ({
              uid,
              name,
              allowSubjective: entryOptIn ?? entryMode === "subjective",
            })),
            { uid: user, name: session.name.trim() || "You", allowSubjective },
          ],
          session.schedule,
          session.preferredMatchId,
          session.activeMatch?.matchId,
        ).find(([uid]) => uid === user)
      : undefined;
  const previewMatch = previewEntry
    ? session.schedule.find((item) => matchMatchesQueue(item, previewEntry[2]))
    : undefined;
  const previewSlotIndex =
    previewEntry && previewMatch ? previewMatch.teams.indexOf(previewEntry[3]) : -1;
  const nextQueueMatchId = session.queue[0]?.[2];
  const nextQueueMatch = nextQueueMatchId
    ? session.schedule.find((item) => matchMatchesQueue(item, nextQueueMatchId))
    : session.schedule.find(
        (item) =>
          item.id !== session.activeMatch?.matchId &&
          (session.preferredMatchId ? item.id === session.preferredMatchId : !played(item)),
      ) ?? session.schedule.find((item) => item.id !== session.activeMatch?.matchId);
  const nextMatchCount = nextQueueMatch
    ? session.queue.filter(([, , m]) => matchMatchesQueue(nextQueueMatch, m)).length
    : 0;
  const activeMatchObj = session.activeMatch
    ? session.schedule.find((item) => item.id === session.activeMatch!.matchId)
    : undefined;
  const activeAssignments = session.activeMatch
    ? Object.entries(session.activeMatch.assignments)
    : [];
  const manualTeamNumber =
    override === "custom" || !match?.teams.length
      ? Number(manualTeamInput)
      : Number(override);
  const manualTeamValid = Number.isInteger(manualTeamNumber) && manualTeamNumber >= 1;
  const teams =
    session.events[session.eventKey]?.teams ??
    [...new Set(session.schedule.flatMap((match) => match.teams))].map(
      (number) => ({
        number,
        name: `Team ${number}`,
      }),
    );
  const scouted = new Set(
    session.reports
      .filter(
        (report) =>
          report.mode === "pit" &&
          (report.eventKey ?? "demo") === session.eventKey,
      )
      .map((report) => report.team),
  );
  return (
    <div className="space-y-5">
      {submittedId && (
        <div role="status" className="notice">
          <Check size={18} />
          {!session.outbox.includes(submittedId)
            ? "Report saved and synced to Firebase."
            : network && !session.offline
              ? "Report saved locally. Uploading to Firebase…"
              : "Report saved locally. Waiting for upload."}
        </div>
      )}
      <div className="page-heading">
        <div>
          <h2>{pit ? "Pit scouting" : "Match scouting"}</h2>
          <p>
            {pit
              ? "Record capabilities and autos before the match."
              : onlineQueueMode
                ? "Join the live queue; lead starts the match and assigns your robot automatically."
                : "Choose a match and scouting mode."}
          </p>
        </div>
        <span className="pill">
          {session.offline
            ? "Offline collection"
            : network
              ? "Online · live queue"
              : "No network · local mode"}
        </span>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            {pit ? "Start an interview" : onlineQueueMode ? "Match queue" : "Your next assignment"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {pit ? (
            <label className="block space-y-2 max-w-xs">
              Team number
              <Input
                type="number"
                min={1}
                value={team}
                onChange={(event) => setTeam(event.target.value)}
              />
            </label>
          ) : (
            <>
              {!onlineQueueMode && (
                <div className="segmented">
                  {(["objective", "subjective"] as const).map((item) => (
                    <button
                      key={item}
                      aria-pressed={mode === item}
                      onClick={() => {
                        setMode(item);
                        setOverride("");
                        void change((current) => ({ ...current, preferredMode: item }));
                      }}
                    >
                      {item === "objective"
                        ? "Objective · counts"
                        : "Subjective · observations"}
                    </button>
                  ))}
                </div>
              )}
              {onlineQueueMode ? (
                <>
                  <label className="report flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 accent-primary"
                      checked={allowSubjective}
                      disabled={saving || queueBusy}
                      onChange={(event) => void handleToggleSubjective(event.target.checked)}
                    />
                    <span className="space-y-1">
                      <strong className="block text-sm text-foreground">
                        Willing to do subjective scouting
                      </strong>
                      <small className="block text-xs text-muted-foreground">
                        Slots 1–6 in a match always scout Objective. If you opt in and are in slot 7+,
                        you can be pulled into the current match for Subjective instead of waiting for
                        the next match.
                      </small>
                    </span>
                  </label>
                  <div className="assignment">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        {myQueueEntry
                          ? `Queue position #${myQueueIndex + 1}`
                          : previewEntry
                            ? "If you join now"
                            : session.activeMatch
                              ? `${activeMatchObj ? matchLabel(activeMatchObj) : session.activeMatch.matchId} in progress`
                              : nextQueueMatch
                                ? `Next match · ${matchLabel(nextQueueMatch)}`
                                : "Queue status"}
                      </span>
                      {(myQueueEntry || previewEntry) && (
                        <span
                          className={`pill ${
                            (myQueueEntry ? myQueueMode : previewEntry?.[4]) === "subjective"
                              ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
                              : "border-sky-500/40 text-sky-300"
                          }`}
                        >
                          {(myQueueEntry ? myQueueMode : previewEntry?.[4]) === "subjective"
                            ? "Subjective"
                            : "Objective"}
                        </span>
                      )}
                    </div>
                    <strong>
                      {myQueueEntry
                        ? `Team ${myQueueEntry[3]} · ${myQueueMode === "subjective" ? "Subjective" : "Objective"}`
                        : previewEntry
                          ? `Team ${previewEntry[3]} · ${previewEntry[4] === "subjective" ? "Subjective" : "Objective"}`
                          : nextQueueMatch
                            ? `${nextMatchCount} slotted`
                            : "Waiting for schedule"}
                    </strong>
                    {myQueueEntry && myQueuedMatch && (
                      <div className="alliance-line">
                        {myQueuedMatch.teams.map((number, index) => (
                          <span
                            key={`${index}-${number}`}
                            className={`${index < 3 ? "red-team" : "blue-team"} ${
                              number === myQueueEntry[3] ? "ring-1 ring-primary" : "opacity-60"
                            }`}
                          >
                            {number}
                          </span>
                        ))}
                      </div>
                    )}
                    <p>
                      {myQueueEntry
                        ? `You will scout ${myQueueMode === "subjective" ? "Subjective" : "Objective"} for Team ${myQueueEntry[3]} in ${
                            myQueuedMatch ? matchLabel(myQueuedMatch) : myQueueEntry[2]
                          }${
                            mySlotIndex >= 0
                              ? ` (${mySlotIndex < 3 ? `Red ${mySlotIndex + 1}` : `Blue ${mySlotIndex - 2}`})`
                              : ""
                          }${
                            myQueueMode === "subjective"
                              ? " (pulled in from slot 7+ after Objective filled)."
                              : "."
                          } Scouting opens automatically when lead starts the match.`
                        : previewEntry
                          ? `Next open slot: ${previewMatch ? matchLabel(previewMatch) : previewEntry[2]}${
                              previewSlotIndex >= 0
                                ? ` (${previewSlotIndex < 3 ? `Red ${previewSlotIndex + 1}` : `Blue ${previewSlotIndex - 2}`})`
                                : ""
                            } · ${
                              previewEntry[4] === "subjective"
                                ? "pulled into Subjective because Objective slots 1–6 are filled."
                                : "Objective coverage."
                            }`
                          : "Join the queue to claim the next open slot across upcoming matches."}
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <label className="block space-y-2 max-w-md">
                    Match
                    <select
                      className="field"
                      value={matchId}
                      onChange={(event) => {
                        setMatchId(event.target.value);
                        setManualMatchPicked(true);
                        setOverride("");
                      }}
                    >
                      {session.schedule.map((match) => (
                        <option key={match.id} value={match.id}>
                          {matchLabel(match)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="assignment">
                    <span>Suggested team</span>
                    <strong>
                      {override
                        ? `Team ${override}`
                        : suggested
                          ? `Team ${suggested}`
                          : "No assignment for this mode"}
                    </strong>
                    <div className="alliance-line">
                      {match?.teams.map((number, index) => (
                        <span
                          key={`${index}-${number}`}
                          className={index < 3 ? "red-team" : "blue-team"}
                        >
                          {number}
                        </span>
                      ))}
                    </div>
                    <p>
                      {match?.time
                        ? `Scheduled ${new Date(match.time * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · `
                        : ""}
                      {offlinePlan
                        ? plannedStation
                          ? `Saved plan ${offlinePlan.id.slice(0, 8)} · ${stationLabel(plannedStation.station)} · ${plannedStation.mode}${plannedStation.backup ? " · backup coverage" : ""}. `
                          : "Connect once to receive your fallback station automatically, or use manual fallback. "
                        : "No published station plan. Your fallback station is stable, but may overlap another scout. "}
                      Confirm the match on the field; schedule times are only a suggestion.
                      {session.offline ? " Background push/pull still runs on spotty connections." : ""}
                    </p>
                  </div>
                  <details className="text-sm text-muted-foreground">
                    <summary>Manual fallback</summary>
                    <label className="block mt-3">
                      Team for this match
                      <select
                        className="field mt-2"
                        value={override}
                        onChange={(event) => setOverride(event.target.value)}
                      >
                        <option value="">Use suggested team</option>
                        {match?.teams.map((number) => (
                          <option key={number}>{number}</option>
                        ))}
                      </select>
                    </label>
                  </details>
                </>
              )}
            </>
          )}
          {queueError && (
            <p role="alert" className="text-sm text-amber-300">
              {queueError}
            </p>
          )}
          {onlineQueueMode ? (
            <>
              <div className="flex flex-wrap gap-3">
                <Button
                  size="lg"
                  variant={myQueueEntry ? "outline" : "default"}
                  disabled={saving || queueBusy || (!myQueueEntry && !session.schedule.length)}
                  onClick={() => void (myQueueEntry ? handleLeaveQueue() : handleJoinQueue())}
                >
                  {queueBusy
                    ? myQueueEntry
                      ? "Leaving queue…"
                      : "Joining queue…"
                    : myQueueEntry
                      ? "Leave queue"
                      : "Join queue"}
                  {!myQueueEntry && <ArrowRight />}
                </Button>
                <Button
                  size="lg"
                  variant={manualOpen ? "secondary" : "outline"}
                  disabled={saving}
                  aria-expanded={manualOpen}
                  onClick={() => {
                    setQueueError("");
                    setManualOpen((open) => !open);
                  }}
                >
                  Manual fallback
                </Button>
                {isLead && (
                  session.activeMatch ? (
                    <Button
                      size="lg"
                      variant="destructive"
                      disabled={saving || queueBusy}
                      onClick={() => void handleLeadEndMatch()}
                    >
                      <Square size={16} />
                      End match
                    </Button>
                  ) : (
                    <Button
                      size="lg"
                      variant="outline"
                      disabled={saving || queueBusy || !session.queue.length}
                      onClick={() => void handleLeadStartMatch()}
                    >
                      <Play size={16} />
                      Start match
                    </Button>
                  )
                )}
              </div>
              {manualOpen && (
                <div className="report space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Select a match and team manually to start scouting without waiting for the queue.
                  </p>
                  <div className="form-grid">
                    <label className="block space-y-2">
                      Mode
                      <select
                        className="field"
                        value={mode}
                        onChange={(event) => setMode(event.target.value as QueueMode)}
                      >
                        <option value="objective">Objective · counts</option>
                        <option value="subjective">Subjective · observations</option>
                      </select>
                    </label>
                    <label className="block space-y-2">
                      Match
                      <select
                        className="field"
                        value={matchId}
                        onChange={(event) => {
                          setMatchId(event.target.value);
                          setOverride("");
                        }}
                      >
                        {session.schedule.map((item) => (
                          <option key={item.id} value={item.id}>
                            {matchLabel(item)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-2">
                      Team
                      <select
                        className="field"
                        value={override}
                        onChange={(event) => setOverride(event.target.value)}
                      >
                        <option value="">Choose team…</option>
                        {match?.teams.map((number, index) => (
                          <option key={`${index}-${number}`} value={String(number)}>
                            {number} ({index < 3 ? `Red ${index + 1}` : `Blue ${index - 2}`})
                          </option>
                        ))}
                        <option value="custom">Custom team number…</option>
                      </select>
                    </label>
                  </div>
                  {(override === "custom" || !match?.teams.length) && (
                    <label className="block space-y-2 max-w-xs">
                      Custom team number
                      <Input
                        type="number"
                        min={1}
                        placeholder="e.g. 955"
                        value={manualTeamInput}
                        onChange={(event) => setManualTeamInput(event.target.value)}
                      />
                    </label>
                  )}
                  <Button
                    disabled={saving || !manualTeamValid}
                    onClick={startManualDraft}
                  >
                    {manualTeamValid ? `Start scouting Team ${manualTeamNumber}` : "Choose a team"}
                    <ArrowRight />
                  </Button>
                </div>
              )}
            </>
          ) : (
            <Button
              size="lg"
              disabled={
                saving ||
                (pit
                  ? !/^\d+$/.test(team) || Number(team) < 1
                  : !suggested && !override)
              }
              onClick={() => ready()}
            >
              {pit ? "Start pit scouting" : "Ready · claim team"}
              <ArrowRight />
            </Button>
          )}
        </CardContent>
      </Card>
      {pit ? (
        <Card>
          <CardHeader>
            <CardTitle>
              Still to interview{" "}
              <span className="text-muted-foreground">
                {teams.length - scouted.size > 0
                  ? teams.filter((team) => !scouted.has(team.number)).length
                  : 0}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="team-grid">
              {teams
                .filter((team) => !scouted.has(team.number))
                .map((team) => (
                  <button
                    key={team.number}
                    disabled={saving || !session.name.trim()}
                    onClick={() => ready(String(team.number))}
                  >
                    <strong>{team.number}</strong>
                    <span>{team.name}</span>
                  </button>
                ))}
            </div>
            {!teams.length && (
              <p className="empty">
                Load an event in Lead desk to get its team list.
              </p>
            )}
          </CardContent>
        </Card>
      ) : onlineQueueMode ? (
        <>
          {session.activeMatch && (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-3">
                <CardTitle>
                  Active match · {activeMatchObj ? matchLabel(activeMatchObj) : session.activeMatch.matchId}
                </CardTitle>
                <span className="pill border-emerald-500/40 text-emerald-300">
                  {activeAssignments.length} scouting
                </span>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {activeAssignments.map(([uid, info]) => (
                    <li
                      key={uid}
                      className={`flex items-center justify-between gap-3 rounded border p-3 ${
                        uid === user ? "border-primary/60 bg-primary/10" : "border-border bg-secondary/40"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="min-w-14 px-2.5 py-1 rounded border border-border bg-secondary text-center text-sm font-semibold tabular-nums">
                          {info.team}
                        </div>
                        <span className="text-sm font-medium">{info.name}</span>
                        <span
                          className={`pill ${
                            info.mode === "subjective"
                              ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
                              : "border-sky-500/40 text-sky-300"
                          }`}
                        >
                          {info.mode === "subjective" ? "Subjective" : "Objective"}
                        </span>
                        {uid === user && (
                          <span className="pill border-primary/50 text-primary">You</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3">
              <CardTitle>Shared queue</CardTitle>
              <span className="pill">{session.queue.length} queued</span>
            </CardHeader>
            <CardContent>
              {session.queue.length ? (
                <ul className="space-y-2">
                  {session.queue.map(([uid, scoutName, queuedMatchKey, queuedTeam, entryMode, entryOptIn], index) => {
                    const isMine = uid === user;
                    const queuedMatch = session.schedule.find((item) =>
                      matchMatchesQueue(item, queuedMatchKey),
                    );
                    const teamIndex = queuedMatch?.teams.indexOf(queuedTeam) ?? -1;
                    const allianceClass =
                      teamIndex >= 0 && teamIndex < 3
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                        : teamIndex >= 3
                          ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                          : "border-border bg-secondary text-foreground";
                    const isNextMatch =
                      !!nextQueueMatch &&
                      (queuedMatch
                        ? queuedMatch.id === nextQueueMatch.id
                        : queuedMatchKey === nextQueueMatchId);
                    const resolvedMode = entryMode ?? "objective";
                    return (
                      <li
                        key={`${uid}-${queuedMatchKey}-${queuedTeam}-${index}`}
                        className={`flex flex-wrap items-center justify-between gap-3 rounded border p-3 ${
                          isMine
                            ? "border-primary/60 bg-primary/10"
                            : "border-border bg-secondary/40"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="text-xs font-mono text-muted-foreground w-6">
                            #{index + 1}
                          </span>
                          <div
                            className={`min-w-14 px-2.5 py-1.5 rounded border text-center text-sm font-semibold tabular-nums ${allianceClass}`}
                          >
                            {queuedTeam}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium truncate">{scoutName}</span>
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
                              {isMine && (
                                <span className="pill border-primary/50 text-primary">You</span>
                              )}
                              {isNextMatch && (
                                <span className="pill border-emerald-500/40 text-emerald-300">
                                  Next match
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground flex flex-wrap gap-2 mt-0.5">
                              <span>
                                {queuedMatch ? matchLabel(queuedMatch) : queuedMatchKey}
                              </span>
                              <span>·</span>
                              <span className="font-mono" title={uid}>
                                {uid.slice(0, 8)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty">
                  No one is in the queue yet.
                </p>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
