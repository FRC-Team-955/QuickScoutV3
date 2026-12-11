import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, QrCode, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { Session } from "@/lib/model";
import { matchLabel } from "@/lib/tba";

export default function OfflineShareCard({
  session,
  onClose,
}: {
  session: Session;
  onClose: () => void;
}) {
  const [includeSynced, setIncludeSynced] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const pendingSet = new Set(session.outbox);
  const reports = session.reports
    .filter((report) => includeSynced || pendingSet.has(report.id))
    .sort((a, b) => b.submittedAt - a.submittedAt);

  const safeIndex = reports.length ? Math.min(index, reports.length - 1) : 0;
  const current = reports[safeIndex];
  const matchedSchedule = current?.matchId
    ? session.schedule.find((item) => item.id === current.matchId)
    : undefined;
  const matchText = current
    ? current.matchId
      ? matchedSchedule
        ? matchLabel(matchedSchedule)
        : current.matchId
      : "Pit interview"
    : "";
  const isPending = current ? pendingSet.has(current.id) : false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-share-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <Card className="w-full max-w-2xl max-h-[90dvh] flex flex-col shadow-2xl border-border">
        <CardHeader className="shrink-0 flex-row items-center justify-between gap-3 border-b border-border">
          <CardTitle id="offline-share-title" className="flex items-center gap-2">
            <QrCode size={18} />
            Share reports offline
          </CardTitle>
          <div className="flex items-center gap-2">
            <span className="pill">
              {reports.length ? `${safeIndex + 1} of ${reports.length}` : "0 reports"}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-9 min-w-9"
              aria-label="Close share reports offline"
              onClick={onClose}
            >
              <X size={16} />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-y-auto space-y-4 pt-4">
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-primary"
              checked={includeSynced}
              onChange={(event) => {
                setIncludeSynced(event.target.checked);
                setIndex(0);
              }}
            />
            <span>Include synced local reports</span>
          </label>

          {current ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 min-w-11 shrink-0"
                  aria-label="Previous report"
                  disabled={safeIndex <= 0}
                  onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
                >
                  <ChevronLeft size={18} />
                </Button>

                <div className="min-w-0 flex-1 text-center">
                  <strong className="block text-base truncate">
                    Team {current.team} · {matchText}
                  </strong>
                  <p className="text-xs text-muted-foreground truncate mt-0.5">
                    {current.mode} · {current.scoutName}
                    {includeSynced ? ` · ${isPending ? "unsynced" : "synced"}` : ""}
                  </p>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 min-w-11 shrink-0"
                  aria-label="Next report"
                  disabled={safeIndex >= reports.length - 1}
                  onClick={() => setIndex((prev) => Math.min(reports.length - 1, prev + 1))}
                >
                  <ChevronRight size={18} />
                </Button>
              </div>

              <div className="stream-placeholder min-h-[260px] sm:min-h-[340px] px-4 text-center">
                <QrCode size={36} className="text-muted-foreground" />
                <h3>QR code ready slot</h3>
                <p>One report per QR</p>
              </div>
            </div>
          ) : (
            <p className="empty">
              {session.reports.length
                ? 'No unsynced reports. Check "Include synced local reports" to share synced ones.'
                : "No local reports on this device yet."}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
