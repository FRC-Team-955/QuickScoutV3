import { useModal } from "@/lib/use-modal";
import { ArrowDown, ArrowUp, Ban, CheckCircle2, ChevronLeft, ChevronRight, Pencil, Star, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatFieldLabel, isYes, type TeamSummary } from "@/lib/analytics";
import { formatPersonName, type Match, type Report, type Session } from "@/lib/model";
import { matchLabel, played } from "@/lib/tba";

export default function TeamDossierCard({
  team,
  session,
  pickRank = null,
  isPicked = false,
  isOut = false,
  customRating = null,
  showCustomRating = false,
  isLead = false,
  searchQuery = "",
  hasPrev = false,
  hasNext = false,
  onPrev,
  onNext,
  onToggleStar,
  onMoveStar,
  onTogglePicked,
  onToggleOut,
  onEditReport,
  onClose,
}: {
  team: TeamSummary;
  session: Session;
  pickRank?: number | null;
  isPicked?: boolean;
  isOut?: boolean;
  customRating?: number | null;
  showCustomRating?: boolean;
  isLead?: boolean;
  searchQuery?: string;
  hasPrev?: boolean;
  hasNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onToggleStar?: (teamNumber: number) => void;
  onMoveStar?: (teamNumber: number, delta: -1 | 1) => void;
  onTogglePicked?: (teamNumber: number) => void;
  onToggleOut?: (teamNumber: number) => void;
  onEditReport?: (report: Report) => void;
  onClose: () => void;
}) {
  const modalRef = useModal(true, onClose);

  const scheduleById = new Map<string, Match>(Object.values(session.events).flatMap(event => event.matches).concat(session.schedule).map(m => [m.id, m]));
  const objectiveReports = team.teamReports.filter((r) => r.mode === "objective");
  const subjectiveReports = team.teamReports.filter((r) => r.mode === "subjective");
  const pit = team.pitReport;
  const query = searchQuery.trim().toLowerCase();

  const pitSpecs = pit
    ? [
        team.pitClimb && `Climb: ${team.pitClimb}`,
        team.underTrench && "Fits under trench",
        team.overBump && "Over bump",
        team.pitShootOnMove && "Shoot on move",
        team.pitPassFuel && "Pass fuel",
        team.pitHopperRaw && `Hopper: ${team.pitHopperRaw}`,
        team.pitBpsRaw && `BPS: ${team.pitBpsRaw}`,
        team.pitShooterType && `Shooter: ${team.pitShooterType}`,
        team.pitDefense !== null && `Pit def: ${team.pitDefense}/5`,
        team.pitAutoModify && `Auto edit: ${team.pitAutoModify}`,
      ].filter((item): item is string => Boolean(item))
    : [];

  const autoIndexes = Array.from({ length: Math.min(12, team.pitAutoCount) }, (_, i) => i + 1);

  return (
    <div ref={modalRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="team-dossier-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <Card className="w-full max-w-4xl max-h-[94dvh] flex flex-col shadow-2xl border-border">
        <CardHeader className="shrink-0 flex-row flex-wrap items-center justify-between gap-3 border-b border-border">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="min-h-9 min-w-9 px-2"
                aria-label="Previous team"
                disabled={!hasPrev}
                onClick={onPrev}
              >
                <ChevronLeft size={16} />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-9 min-w-9 px-2"
                aria-label="Next team"
                disabled={!hasNext}
                onClick={onNext}
              >
                <ChevronRight size={16} />
              </Button>
            </div>
            <div className="min-w-0">
              <CardTitle id="team-dossier-title" className="truncate">
                Team {team.team}
                {team.name && team.name !== `Team ${team.team}` ? ` ${team.name}` : ""}
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                {team.tbaRank !== null && <span>Rank #{team.tbaRank} ({team.tbaRecord})</span>}
                {team.localOpr !== null && <span>Qual OPR {team.localOpr.toFixed(1)}</span>}
                {team.localOpr === null && team.tbaOpr !== null && <span>TBA OPR {team.tbaOpr.toFixed(1)}</span>}
                {showCustomRating && customRating !== null && (
                  <span>
                    Custom rating {customRating.toFixed(1)} ({team.matches}m)
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isLead && (
              <>
                <Button
                  variant={pickRank !== null ? "default" : "outline"}
                  size="sm"
                  onClick={() => onToggleStar?.(team.team)}
                >
                  <Star size={14} fill={pickRank !== null ? "currentColor" : "none"} />
                  {pickRank !== null ? `Pick #${pickRank}` : "Add to pick order"}
                </Button>
                {pickRank !== null && onMoveStar && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="px-2"
                      aria-label="Move up pick order"
                      disabled={pickRank <= 1}
                      onClick={() => onMoveStar(team.team, -1)}
                    >
                      <ArrowUp size={14} />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="px-2"
                      aria-label="Move down pick order"
                      onClick={() => onMoveStar(team.team, 1)}
                    >
                      <ArrowDown size={14} />
                    </Button>
                  </>
                )}
                <Button
                  variant={isPicked ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => onTogglePicked?.(team.team)}
                >
                  <CheckCircle2 size={14} />
                  {isPicked ? "Picked" : "Mark picked"}
                </Button>
                <Button
                  variant={isOut ? "destructive" : "outline"}
                  size="sm"
                  onClick={() => onToggleOut?.(team.team)}
                >
                  <Ban size={14} />
                  {isOut ? "Restore team" : "Rule out"}
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-9 min-w-9"
              aria-label="Close team card"
              onClick={onClose}
            >
              <X size={16} />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="team-detail-content overflow-y-auto space-y-5 pt-4">
          <div className="metrics-grid">
            <div className="metric">
              <div className="metric-label">Avg fuel</div>
              <strong>{team.matches ? team.total.toFixed(1) : "—"}</strong>
              <p>
                {team.matches
                  ? `Auto ${team.auto.toFixed(1)}, Teleop ${team.teleop.toFixed(1)} (Last 3: ${team.last3Total.toFixed(1)})`
                  : "No objective reports"}
              </p>
            </div>
            <div className="metric">
              <div className="metric-label">Fuel range</div>
              <strong>{team.matches ? team.totalMin === team.totalMax ? team.totalMin.toFixed(0) : `${team.totalMin.toFixed(0)}–${team.totalMax.toFixed(0)}` : "—"}</strong>
              <p>
                {team.matches >= 2 && team.fuelStdDev !== null
                  ? `±${team.fuelStdDev.toFixed(1)} fuel across ${team.matches} matches`
                  : `${team.matches} match${team.matches === 1 ? "" : "es"}`}
              </p>
            </div>
            <div className="metric">
              <div className="metric-label">Best climb</div>
              <strong>{team.matches ? team.maxClimb ? `L${team.maxClimb}` : "None" : "—"}</strong>
              <p>
                {team.matches
                  ? `${team.climbRate.toFixed(0)}% success, Auto climb ${team.autoClimbRate.toFixed(0)}%`
                  : pit && team.pitClimb
                    ? `Pit: ${team.pitClimb}`
                    : "No data"}
              </p>
            </div>
            <div className="metric">
              <div className="metric-label">Reliability & Def</div>
              <strong>{team.matches ? `${team.deadRate.toFixed(0)}% dead` : "—"}</strong>
              <p>
                {team.matches
                  ? `Tipped ${team.tippedRate.toFixed(0)}%, Def ${team.defense.toFixed(1)}/4, SOTM ${team.sotmRate.toFixed(0)}%`
                  : "No match data"}
              </p>
            </div>
          </div>

          {(team.tbaOpr !== null || team.tbaDpr !== null || team.tbaCcwm !== null) && <details className="plain-section"><summary>TBA ratings</summary>
            <div className="matchup-facts">
              {team.tbaOpr !== null && <span>Official OPR {team.tbaOpr.toFixed(1)}</span>}
              {team.tbaDpr !== null && <span>DPR {team.tbaDpr.toFixed(1)}</span>}
              {team.tbaCcwm !== null && <span>CCWM {team.tbaCcwm.toFixed(1)}</span>}
            </div>
          </details>}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3>Pit specs & autos ({team.pit})</h3>
              {pit && isLead && onEditReport && (
                <Button variant="ghost" size="sm" onClick={() => onEditReport(pit)}>
                  <Pencil size={13} />
                  Edit pit
                </Button>
              )}
            </div>
            {pit ? (
              <div className="report space-y-3">
                <ul className="pit-facts">
                  {pitSpecs.map((spec) => (
                    <li key={spec}>
                      {spec}
                    </li>
                  ))}
                </ul>
                {autoIndexes.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {autoIndexes.map((idx) => {
                      const prefix = `auto_${idx}_`;
                      const entries = Object.entries(pit.values).filter(
                        ([k, v]) => k.startsWith(prefix) && String(v ?? "").trim(),
                      );
                      if (!entries.length) return null;
                      return (
                        <div key={idx} className="rounded border border-border p-2.5 text-xs space-y-1">
                          <strong className="block text-foreground">Auto {idx}</strong>
                          {entries.map(([k, v]) => (
                            <p key={k} className="text-muted-foreground">
                              <span className="text-foreground">{formatFieldLabel(k.replace(/^auto_\d+_/, ""))}:</span> {String(v)}
                            </p>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}
                <dl className="report-values">
                  {Object.entries(pit.values)
                    .filter(
                      ([k, v]) =>
                        !k.startsWith("auto_") &&
                        k !== "autoCount" &&
                        ![
                          "climb-level",
                          "size-constraints",
                          "shooting-capabilities",
                          "fuel-hopper",
                          "bps",
                          "shooter-type",
                          "defense-rating",
                          "modify-autos",
                        ].includes(k) &&
                        String(v ?? "").trim(),
                    )
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt>{formatFieldLabel(k)}</dt>
                        <dd>{String(v).replaceAll(" | ", ", ")}</dd>
                      </div>
                    ))}
                </dl>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No pit report recorded yet.</p>
            )}
          </section>

          <details className="plain-section">
            <summary>Match reports ({objectiveReports.length})</summary>
            {objectiveReports.length ? (
              <div className="space-y-2">
                {objectiveReports.map((report) => {
                  const match = report.matchId ? scheduleById.get(report.matchId) : undefined;
                  const noteEntries = Object.entries(report.values).filter(
                    ([k, v]) =>
                      ["autonomousNotes", "teleopNotes", "endGameNotes", "notes", "teamNumberNotes"].includes(k) &&
                      String(v ?? "").trim(),
                  );
                  const dead = isYes(report.values.dead);
                  const tipped = isYes(report.values.tipped);
                  const sotm = isYes(report.values.shootingOnMove);
                  return (
                    <div key={report.id} className="report space-y-2 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{match ? matchLabel(match) : report.matchId ?? "Match"}</strong>
                          <span className="text-xs text-muted-foreground">by {formatPersonName(report.scoutName)}</span>
                          {match && played(match) && (
                            <span className="text-xs text-muted-foreground">
                              TBA {match.redScore}–{match.blueScore}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">
                            Auto {Number(report.values.autoFuel ?? 0)}, Teleop {Number(report.values.teleopFuel ?? 0)}
                          </span>
                          <span className="text-xs text-muted-foreground">Climb: {String(report.values.climb || "None")}</span>
                          {String(report.values.defense || "None") !== "None" && (
                            <span className="text-xs text-muted-foreground">Def: {String(report.values.defense)}</span>
                          )}
                          {sotm && <span className="text-xs text-muted-foreground">SOTM</span>}
                          {tipped && <span className="pill text-amber-300 border-amber-500/50">Tipped</span>}
                          {dead && <span className="pill text-rose-300 border-rose-500/50">Dead</span>}
                          {isLead && onEditReport && (
                            <Button variant="ghost" size="sm" onClick={() => onEditReport(report)}>
                              <Pencil size={13} />
                            </Button>
                          )}
                        </div>
                      </div>
                      {noteEntries.length > 0 && (
                        <div className="text-xs text-muted-foreground space-y-1 pt-1 border-t border-border/60">
                          {noteEntries.map(([k, v]) => (
                            <p key={k}>
                              <strong className="text-foreground">{formatFieldLabel(k)}:</strong> {String(v)}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No objective match reports yet.</p>
            )}
          </details>

          <section className="space-y-2">
            <h3>Subjective observations ({subjectiveReports.length})</h3>
            {subjectiveReports.length ? (
              <div className="space-y-2">
                {subjectiveReports.map((report) => {
                  const match = report.matchId ? scheduleById.get(report.matchId) : undefined;
                  const populated = Object.entries(report.values).filter(([, v]) => String(v ?? "").trim());
                  return (
                    <div key={report.id} className="report space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <strong>
                          {match ? matchLabel(match) : report.matchId ?? "Match"} ({formatPersonName(report.scoutName)})
                        </strong>
                        {isLead && onEditReport && (
                          <Button variant="ghost" size="sm" onClick={() => onEditReport(report)}>
                            <Pencil size={13} />
                            Edit
                          </Button>
                        )}
                      </div>
                      {populated.length ? (
                        <dl className="report-values">
                          {populated.map(([k, v]) => {
                            const text = String(v);
                            const matched = query && text.toLowerCase().includes(query);
                            return (
                              <div key={k} className={matched ? "border-primary/60" : undefined}>
                                <dt>{formatFieldLabel(k)}</dt>
                                <dd>{text}</dd>
                              </div>
                            );
                          })}
                        </dl>
                      ) : (
                        <p className="text-xs text-muted-foreground">Empty subjective report.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No subjective observations yet.</p>
            )}
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
