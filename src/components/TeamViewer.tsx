import TeamDossierCard from "./TeamDossierCard";
import { eventReports, summarizeTeams } from "@/lib/analytics";
import type { EventPicklist, Report, Session } from "@/lib/model";
import type { ChangeSession } from "@/lib/use-session";

export default function TeamViewer({ number, session, change, isLead, onClose }: {
  number: number; session: Session; change: ChangeSession; isLead: boolean; onClose: () => void;
}) {
  const event = session.events[session.eventKey];
  const teams = event?.teams ?? [];
  const team = summarizeTeams(eventReports(session.reports, session.eventKey), {
    eventTeams: teams.some(team => team.number === number) ? teams : [...teams, { number, name: "" }],
    schedule: session.schedule, eventData: event, absent: session.absent,
  }).find(team => team.team === number);
  if (!team) return null;
  const picks = session.picklistByEvent?.[session.eventKey] ?? { starred: [], out: [], picked: [] };
  const updatePicks = (update: (picks: EventPicklist) => EventPicklist) => void change(current => ({
    ...current, picklistByEvent: {
      ...current.picklistByEvent,
      [current.eventKey]: update(current.picklistByEvent?.[current.eventKey] ?? { starred: [], out: [], picked: [] }),
    },
  }));
  const toggle = (list: number[], number: number) => list.includes(number) ? list.filter(team => team !== number) : [...list, number];
  async function edit(report: Report) {
    const returnTo = window.location.hash.slice(1);
    const saved = await change(current => {
      if (current.draft && current.draft.id !== report.id) throw new Error("Finish or discard your active draft before editing another report.");
      return { ...current, draft: { ...report, values: { ...report.values }, returnTo } };
    });
    if (saved) { onClose(); window.location.hash = report.mode === "pit" ? "pit" : "scouting"; }
  }
  return <TeamDossierCard team={team} session={session} isLead={isLead} onClose={onClose}
    pickRank={picks.starred.includes(number) ? picks.starred.indexOf(number) + 1 : null}
    isPicked={picks.picked.includes(number)} isOut={picks.out.includes(number)}
    onToggleStar={number => updatePicks(picks => ({ ...picks, starred: toggle(picks.starred, number), out: picks.out.filter(team => team !== number) }))}
    onTogglePicked={number => updatePicks(picks => ({ ...picks, picked: toggle(picks.picked, number) }))}
    onToggleOut={number => updatePicks(picks => ({ ...picks, out: toggle(picks.out, number), starred: picks.starred.filter(team => team !== number) }))}
    onMoveStar={(number, delta) => updatePicks(picks => {
      const starred = [...picks.starred], from = starred.indexOf(number), to = from + delta;
      if (from >= 0 && to >= 0 && to < starred.length) [starred[from], starred[to]] = [starred[to], starred[from]];
      return { ...picks, starred };
    })}
    onEditReport={isLead ? report => void edit(report) : undefined}
  />;
}
