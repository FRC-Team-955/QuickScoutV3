import { Users, Trophy, Target, Layers } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Metric from "@/components/Metric";
import MatchCard from "@/components/MatchCard";
import { eventReports, summarizeTeams } from "@/lib/analytics";
import { matchLabel, played } from "@/lib/tba";
import type { Session } from "@/lib/model";

export default function Dashboard({
  session,
  navigate,
}: {
  session: Session;
  navigate: (page: string) => void;
}) {
  const reports = eventReports(session.reports, session.eventKey);
  const event = session.events[session.eventKey];
  const matches = session.schedule;
  const stats = summarizeTeams(reports, {
    eventTeams: event?.teams,
    schedule: matches,
    eventData: event,
    absent: session.absent,
  });
  const completed = matches.filter(played);
  const totalTeams = stats.length;
  const observedTeams = stats.filter((t) => t.matches > 0 || t.pit > 0 || t.subjective > 0).length;
  const missingObjective = stats.filter((t) => t.matches === 0);
  const missingPit = stats.filter((t) => t.pit === 0);
  const upcoming = matches.filter((match) => !played(match)).slice(0, 6);
  const nextHome = matches.find((match) => !played(match) && match.teams.includes(session.homeTeam));
  const homeInfo = stats.find((t) => t.team === session.homeTeam);

  return (
    <div className="space-y-6">
      <div className="overview-hero">
        <div>
          <h2>Overview</h2>
        </div>
        <Button size="sm" onClick={() => navigate("scouting")}>
          Start scouting
        </Button>
      </div>
      <div className="metrics-grid overview-stats">
        <Metric
          label="Teams observed"
          value={`${observedTeams} / ${totalTeams}`}
          hint={`${missingObjective.length} missing match data`}
          icon={<Users size={17} />}
        />
        <Metric
          label="Matches played"
          value={`${completed.length} / ${matches.length}`}
          icon={<Trophy size={17} />}
        />
        <Metric
          label="Pit coverage"
          value={`${stats.filter((t) => t.pit > 0).length} / ${totalTeams}`}
          hint={`${missingPit.length} teams left`}
          icon={<Target size={17} />}
        />
        <Metric
          label="Reports saved"
          value={reports.length}
          hint={`${session.outbox.length} pending upload`}
          icon={<Layers size={17} />}
        />
      </div>
      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>
              Top teams{" "}
              <span className="text-muted-foreground text-sm">
                by observed fuel
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2">
              {stats
                .filter((team) => team.matches)
                .slice(0, 4)
                .map((team, index) => (
                  <button
                    key={team.team}
                    className="team-summary"
                    onClick={() => navigate(`analytics:${team.team}`)}
                  >
                    <span className="rank">{index + 1}</span>
                    <div>
                      <h3>Team {team.team}</h3>
                      <p>
                        {team.name !== `Team ${team.team}`
                          ? team.name
                          : `${team.matches} matches observed`}
                      </p>
                    </div>
                    <div className="team-summary-stats">
                      <strong>
                        {team.total.toFixed(1)}
                        <small>
                          Avg fuel{team.consistency !== null ? ` (${team.consistency}% cons)` : ""}
                        </small>
                      </strong>
                      <strong>
                        {team.climbRate.toFixed(0)}%<small>Climb ({`L${team.climb.toFixed(1)}`})</small>
                      </strong>
                    </div>
                  </button>
                ))}
            </div>
            {!stats.some((team) => team.matches) && (
              <p className="empty">
                No objective match reports yet.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Team {session.homeTeam} status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              {homeInfo?.tbaRank !== null && homeInfo?.tbaRank !== undefined && (
                <span className="pill">Rank #{homeInfo.tbaRank} ({homeInfo.tbaRecord})</span>
              )}
              {(homeInfo?.localOpr ?? homeInfo?.tbaOpr) !== null &&
                (homeInfo?.localOpr ?? homeInfo?.tbaOpr) !== undefined && (
                  <span className="pill">
                    OPR {(homeInfo!.localOpr ?? homeInfo!.tbaOpr)!.toFixed(1)}
                  </span>
                )}
              {homeInfo && homeInfo.matches > 0 && (
                <span className="pill">Avg fuel {homeInfo.total.toFixed(1)}</span>
              )}
            </div>

            {nextHome ? (
              <div className="space-y-2 text-sm">
                <p className="text-muted-foreground">
                  Next up: <strong className="text-foreground">{matchLabel(nextHome)}</strong>
                  {nextHome.time
                    ? ` at ${new Date(nextHome.time * 1000).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}`
                    : ""}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {nextHome.teams.map((t, i) => (
                    <button
                      key={`${i}-${t}`}
                      type="button"
                      onClick={() => navigate(`analytics:${t}`)}
                      className={`pill hover:border-primary ${
                        i < 3 ? "text-rose-300 border-rose-500/40" : "text-sky-300 border-sky-500/40"
                      } ${t === session.homeTeam ? "font-bold underline" : ""}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No upcoming match for Team {session.homeTeam}.</p>
            )}

            <div className="border-t border-border pt-3 space-y-2 text-xs text-muted-foreground">
              <p>
                Coverage gaps: <b className="text-foreground">{missingObjective.length}</b> teams with 0 match reports,{" "}
                <b className="text-foreground">{missingPit.length}</b> missing pit
              </p>
              <Button variant="outline" size="sm" onClick={() => navigate("analytics")}>
                Open team search & ranking →
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
      <div className="flex justify-between items-center">
        <h3>Coming up next</h3>
        <Button variant="ghost" onClick={() => navigate("matches")}>
          Full schedule →
        </Button>
      </div>
      <div className="match-grid">
        {upcoming.map((match) => (
          <MatchCard key={match.id} match={match} homeTeam={session.homeTeam} />
        ))}
      </div>
      {!upcoming.length && (
        <p className="empty">
          No upcoming matches cached.
        </p>
      )}
    </div>
  );
}
