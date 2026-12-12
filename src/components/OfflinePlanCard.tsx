import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { stationLabel, type Session } from "@/lib/model";

export default function OfflinePlanCard({ session }: { session: Session }) {
  const plan = session.offlinePlans?.[session.eventKey];
  const assignments = Object.entries(plan?.assignments ?? {});
  return (
    <Card>
      <CardHeader><CardTitle>Automatic offline coverage</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Publish the schedule. Scouts receive a fallback station automatically when they connect
          to scouting, and keep it through the day. No roster entry needed.
        </p>
        <p className="text-sm">
          {new Set(assignments.filter(([, row]) => row.mode === "objective").map(([, row]) => row.station)).size}/6 objective stations ·{" "}
          {new Set(assignments.filter(([, row]) => row.mode === "subjective").map(([, row]) => row.station)).size}/6 subjective stations
        </p>
        {assignments.map(([uid, row]) => (
          <div key={uid} className="report flex flex-wrap justify-between gap-2 text-sm">
            <strong>{row.name}</strong>
            <span>{stationLabel(row.station)} · {row.mode}{row.backup ? " · backup" : ""}</span>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">
          {plan ? `Day ${plan.day ?? "current"} · plan ${plan.id.slice(0, 8)}. ` : "No schedule plan published yet. "}
          Scouts must connect once to cache their assignment. Publishing again today preserves stations;
          the next day's publication starts a fresh roster.
        </p>
      </CardContent>
    </Card>
  );
}
