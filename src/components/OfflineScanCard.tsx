import { useEffect, useRef, useState } from "react";
import { RefreshCw, ScanLine, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { Session } from "@/lib/model";
import { matchLabel } from "@/lib/tba";
import { mergeScannedReports, parseQrPayload } from "@/lib/transfer";
import type { ChangeSession } from "@/lib/use-session";

export default function OfflineScanCard({
  session,
  change,
  userUid,
  isLead,
  onClose,
}: {
  session: Session;
  change: ChangeSession;
  userUid: string;
  isLead: boolean;
  onClose: () => void;
}) {
  const [scannedCount, setScannedCount] = useState(0);
  const [status, setStatus] = useState("");
  const [statusKind, setStatusKind] = useState<"ok" | "warn" | "error">("ok");
  const [cameraState, setCameraState] = useState<"starting" | "active" | "error">("starting");
  const [cameraRetry, setCameraRetry] = useState(0);

  const latestRef = useRef({
    change,
    eventKey: session.eventKey,
    schedule: session.schedule,
    userUid,
    isLead,
  });
  latestRef.current = {
    change,
    eventKey: session.eventKey,
    schedule: session.schedule,
    userUid,
    isLead,
  };

  const lastScanRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const processingRef = useRef(false);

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

  useEffect(() => {
    let cancelled = false;
    let instance: import("html5-qrcode").Html5Qrcode | null = null;
    setCameraState("starting");

    async function handleDecoded(decodedText: string) {
      const now = Date.now();
      if (
        processingRef.current ||
        (lastScanRef.current.text === decodedText && now - lastScanRef.current.at < 1500)
      ) {
        return;
      }
      lastScanRef.current = { text: decodedText, at: now };
      processingRef.current = true;
      try {
        const { change: save, eventKey, schedule, userUid: uid, isLead: lead } = latestRef.current;
        const imported = parseQrPayload(decodedText, eventKey);
        let outcome = { added: 0, duplicates: 0, queued: 0, localOnly: 0 };
        const saved = await save((current) => {
          const result = mergeScannedReports(current, imported, { uid, isLead: lead });
          outcome = result;
          return result.session;
        });
        if (!saved || cancelled) return;

        const first = imported[0];
        const matched = first?.matchId
          ? schedule.find((item) => item.id === first.matchId)
          : undefined;
        const label = first
          ? `Team ${first.team} · ${
              first.matchId ? (matched ? matchLabel(matched) : first.matchId) : "Pit"
            }`
          : `${imported.length} report(s)`;

        if (outcome.added > 0) {
          setScannedCount((count) => count + outcome.added);
          setStatusKind("ok");
          setStatus(
            outcome.localOnly > 0 && outcome.queued === 0
              ? `Added ${label} locally (only Lead or the original scout can upload it).`
              : outcome.queued > 0
                ? `Added ${label} (queued for sync).`
                : `Added ${label}.`,
          );
        } else {
          setStatusKind("warn");
          setStatus(`Already on this device: ${label}`);
        }
      } catch (error) {
        if (!cancelled) {
          setStatusKind("error");
          setStatus(error instanceof Error ? error.message : String(error));
        }
      } finally {
        processingRef.current = false;
      }
    }

    async function startScanner() {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (cancelled) return;
        const scanner = new Html5Qrcode("quickscout-qr-reader", {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
        instance = scanner;
        const scanConfig = {
          fps: 10,
          qrbox: (width: number, height: number) => {
            const size = Math.floor(Math.min(width, height) * 0.8);
            return { width: size, height: size };
          },
        };
        try {
          await scanner.start(
            { facingMode: "environment" },
            scanConfig,
            (text) => {
              void handleDecoded(text);
            },
            () => {},
          );
        } catch {
          const cameras = await Html5Qrcode.getCameras();
          if (cancelled || !cameras.length) {
            throw new Error("No camera available. Check camera permissions or HTTPS.");
          }
          await scanner.start(
            cameras[0].id,
            scanConfig,
            (text) => {
              void handleDecoded(text);
            },
            () => {},
          );
        }
        if (cancelled) {
          if (scanner.isScanning) await scanner.stop().catch(() => {});
          scanner.clear();
          return;
        }
        setCameraState("active");
      } catch (error) {
        if (!cancelled) {
          setCameraState("error");
          setStatusKind("error");
          setStatus(
            error instanceof Error
              ? error.message
              : "Could not start camera. Check permissions.",
          );
        }
      }
    }

    void startScanner();
    return () => {
      cancelled = true;
      const active = instance;
      instance = null;
      if (active) {
        const stopPromise = active.isScanning ? active.stop().catch(() => {}) : Promise.resolve();
        void stopPromise.finally(() => {
          try {
            active.clear();
          } catch {
            // Ignore cleanup if DOM node was already removed.
          }
        });
      }
    };
  }, [cameraRetry]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-scan-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <Card className="w-full max-w-2xl max-h-[94dvh] flex flex-col shadow-2xl border-border">
        <CardHeader className="shrink-0 flex-row items-center justify-between gap-3 border-b border-border">
          <CardTitle id="offline-scan-title" className="flex items-center gap-2">
            <ScanLine size={18} />
            Scan reports offline
          </CardTitle>
          <div className="flex items-center gap-2">
            <span className="pill">{scannedCount} added</span>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-9 min-w-9"
              aria-label="Close scan reports offline"
              onClick={onClose}
            >
              <X size={16} />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-y-auto space-y-4 pt-4">
          <p className="text-xs text-muted-foreground">
            Point the camera at a scout's QR code to add it locally. Repeated scans are skipped automatically.
          </p>

          <div className="relative overflow-hidden rounded border border-border bg-black min-h-[260px] sm:min-h-[340px] flex items-center justify-center">
            <div id="quickscout-qr-reader" className="w-full" />
            {cameraState === "starting" && (
              <p className="absolute text-sm text-muted-foreground">Starting camera…</p>
            )}
          </div>

          {cameraState === "error" && (
            <Button
              variant="outline"
              onClick={() => {
                setStatus("");
                setCameraRetry((count) => count + 1);
              }}
            >
              <RefreshCw size={15} />
              Retry camera
            </Button>
          )}

          {status && (
            <p
              role="status"
              className={`notice ${
                statusKind === "error"
                  ? "border-red-400 text-red-300"
                  : statusKind === "warn"
                    ? "border-amber-500/50 text-amber-300"
                    : ""
              }`}
            >
              {status}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
