import { Input } from "@/components/ui/input";
import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Metric from "@/components/Metric";
import { calculateOpr } from "@/lib/opr";
import { publishAbsentMarks } from "@/lib/sync";
import { matchLabel, played } from "@/lib/tba";
import type { Session } from "@/lib/model";
import type { ChangeSession } from "@/lib/use-session";

export default function OPR({
  session,
  change,
  isLead = false,
  network = false,
  onServerContact,
  navigate,
}: {
  session: Session;
  change: ChangeSession;
  isLead?: boolean;
  network?: boolean;
  onServerContact?: () => void;
  navigate?: (page: string) => void;
}) {
  const [attendanceSearch, setAttendanceSearch] = useState("");
  const [level, setLevel] = useState("qm");
  const [syncError, setSyncError] = useState("");
  const matches = session.schedule.filter((match) => level === "all" || (match.level ?? "qm") === level);
  const rows = useMemo(() => calculateOpr(matches, session.absent), [matches, session.absent]);
  const eventData = session.events[session.eventKey];
  const official = eventData?.officialOprs ?? {};
  const dprs = eventData?.officialDprs ?? {};
  const ccwms = eventData?.officialCcwms ?? {};
  const rankings = eventData?.rankings ?? {};

  async function toggleAbsent(matchId: string, team: number) {
    setSyncError("");
    const currentList = session.absent[matchId] ?? [];
    const nextList = currentList.includes(team)
      ? currentList.filter((number) => number !== team)
      : [...currentList, team];
    const nextAbsent = { ...session.absent };
    if (nextList.length) nextAbsent[matchId] = nextList;
    else delete nextAbsent[matchId];

    await change((current) => ({ ...current, absent: nextAbsent }));
    if (isLead && network) {
      try {
        await publishAbsentMarks({ ...session, absent: nextAbsent }, nextAbsent);
        onServerContact?.();
      } catch (error) {
        setSyncError(error instanceof Error ? error.message : String(error));
      }
    }
  }

  return (
    <div className="space-y-5">
      <div className="page-heading">
        <h2>Offensive power rating</h2>
      </div>
      <div className="filter-bar">
        <label>
          Calculation scope
          <select className="field" value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="qm">Qualifications</option>
            <option value="all">All rounds</option>
            <option value="sf">Semifinals</option>
            <option value="f">Finals</option>
          </select>
        </label>
      </div>
      <div className="compact-metrics">
        <Metric label="Scored matches" value={matches.filter(played).length} />
        <Metric label="Teams in calculation" value={rows.length} />
        <Metric
          label="Absent observations"
          value={matches.reduce((sum, match) => sum + (session.absent[match.id]?.length ?? 0), 0)}
        />
      </div>
      {syncError && (
        <p role="alert" className="notice text-amber-300">
          {syncError}
        </p>
      )}
      {isLead && <details className="plain-section">
        <summary>Correct match attendance</summary>
        <Input aria-label="Find attendance match" placeholder="Team or match number" value={attendanceSearch} onChange={e => setAttendanceSearch(e.target.value)} />
        <div className="space-y-3 attendance-list">
          {matches.filter(played).filter(match => !attendanceSearch.trim() || matchLabel(match).toLowerCase().includes(attendanceSearch.toLowerCase()) || match.teams.some(team => String(team) === attendanceSearch.trim())).map((match) => (
            <details className="report" key={match.id}>
              <summary>
                {matchLabel(match)}: {match.redScore}–{match.blueScore}
              </summary>
              <div className="flex flex-wrap gap-4 mt-3">
                {match.teams.map((team) => (
                  <label key={team} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={session.absent[match.id]?.includes(team) ?? false}
                      onChange={() => void toggleAbsent(match.id, team)}
                    />
                    {team} absent
                  </label>
                ))}
              </div>
            </details>
          ))}
        </div>
      </details>}
      <Card>
        <CardHeader>
          <CardTitle>{level === "qm" ? "Qualification OPR" : "OPR rankings"}</CardTitle>
          {level !== "qm" && <p className="text-xs text-muted-foreground">Repeated playoff partners limit how well OPR separates individual teams.</p>}
        </CardHeader>
        <CardContent>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Team</th>
                  <th>TBA Rank</th>
                  <th>Local OPR</th>
                  <th>TBA OPR</th>
                  <th>DPR</th>
                  <th>CCWM</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const key = `frc${row.team}`;
                  const rank = rankings[key];
                  return (
                    <tr key={row.team}>
                      <td>{index + 1}</td>
                      <td>
                        <button
                          type="button"
                          className="text-primary font-semibold"
                          onClick={() => navigate?.(`analytics:${row.team}`)}
                        >
                          {row.team}
                        </button>
                      </td>
                      <td>{rank ? `#${rank.rank} (${rank.wins}-${rank.losses}-${rank.ties})` : "—"}</td>
                      <td>{row.opr.toFixed(2)}</td>
                      <td>{official[key]?.toFixed(2) ?? "—"}</td>
                      <td>{dprs[key]?.toFixed(2) ?? "—"}</td>
                      <td>{ccwms[key]?.toFixed(2) ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && <p className="empty">Load played TBA matches to calculate OPR.</p>}
        </CardContent>
      </Card>

    </div>
  );
}
