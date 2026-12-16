import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { formatPersonName, stationLabel, type Session } from "@/lib/model";

export default function OfflinePlanCard({ session }: { session: Session }) {
  const plan = session.offlinePlans?.[session.eventKey];
  const assignments = Object.entries(plan?.assignments ?? {});
  return (
    <Card>
      <CardHeader><CardTitle>Offline station roster</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm">
          {plan ? `Day ${plan.day ?? "current"}: ` : ""}
          {new Set(assignments.filter(([, row]) => row.mode === "objective").map(([, row]) => row.station)).size}/6 objective,{" "}
          {new Set(assignments.filter(([, row]) => row.mode === "subjective").map(([, row]) => row.station)).size}/6 subjective
        </p>
        {assignments.map(([uid, row]) => (
          <div key={uid} className="report flex flex-wrap justify-between gap-2 text-sm">
            <strong>{formatPersonName(row.name)}</strong>
            <span>{stationLabel(row.station)} ({row.mode}{row.backup ? ", backup" : ""})</span>
          </div>
        ))}
        {!plan && (
          <p className="text-sm text-muted-foreground">No schedule plan published yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
