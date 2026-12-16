import { useModal } from "./lib/use-modal";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Wifi, WifiOff, ArrowDownToLine, QrCode, RefreshCw, ScanLine, X } from "lucide-react";
import SuccessFeedback from "./components/SuccessFeedback";
import { Menu, ClipboardList, CalendarDays, LayoutDashboard } from "lucide-react";
import { Button } from "./components/ui/button";
import OfflineShareCard from "./components/OfflineShareCard";
import Scouting from "./pages/Scouting";
import Dashboard from "./pages/Dashboard";
import Matches from "./pages/Matches";
import Lead from "./pages/Lead";
import OPR from "./pages/OPR";
import Leaderboard from "./pages/Leaderboard";
import PitDisplay from "./pages/PitDisplay";
import { useSession } from "./lib/use-session";
import { useEvent } from "./lib/use-event";
import { download, validate } from "./lib/transfer";
import { onAuthStateChanged, reload } from "firebase/auth";
import { auth, db } from "./lib/firebase";
import type { User } from "firebase/auth";
import { signOut, sendEmailVerification } from "firebase/auth";
import AuthPanel from "./components/AuthPanel";
import { collection, doc, getDocFromServer, getDocsFromServer, onSnapshot, setDoc, disableNetwork, enableNetwork } from "firebase/firestore";
import BrosNotLead from "./pages/BrosNotLead";
import { applyPublishedSchedule, formatPersonName, type Report, type Session } from "./lib/model";
import { acknowledgeUpload, mergeDownloadedReports, parseQueueDoc, withTimeout } from "./lib/sync";
const Analytics = lazy(() => import("./pages/Analytics"));
const OfflineScanCard = lazy(() => import("./components/OfflineScanCard"));
const tabs = [
  { id: "dashboard", label: "Overview" },
  { id: "scouting", label: "Scouting" },
  { id: "pit", label: "Pit scouting" },
  { id: "matches", label: "Match schedule" },
  { id: "analytics", label: "Analytics" },
  { id: "opr", label: "OPR" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "pit-display", label: "Pit display" },
  { id: "lead", label: "Lead desk" },
];
const route = () => {
  const hash = window.location.hash.slice(1);
  return tabs.some((tab) => tab.id === hash.split(":")[0]) ? hash : "scouting";
};
export default function App() {
  const { session, change, error, saving } = useSession();
  const [tab, setTab] = useState(route);
  const [network, setNetwork] = useState(navigator.onLine);
  const [lastServerContact, setLastServerContact] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [isLead, setIsLead] = useState<true | false | undefined>(undefined);
  const [roleError, setRoleError] = useState("");
  const [roleRetry, setRoleRetry] = useState(0);
  const [usingSavedRole, setUsingSavedRole] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [confirmDeleteLocal, setConfirmDeleteLocal] = useState(false);
  const menuRef = useModal(menuOpen, () => setMenuOpen(false));
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 700px)");
    const closeOnDesktop = () => { if (!mobile.matches) setMenuOpen(false); };
    mobile.addEventListener("change", closeOnDesktop);
    return () => mobile.removeEventListener("change", closeOnDesktop);
  }, []);
  const source = useEvent(session, change, network);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const transferBusy = useRef(false);
  const sessionReady = session !== null;
  const schoolAccount = /^[^@]+@student[.]csd509j[.]net$/.test(user?.email ?? "");
  const accountAuthorized =
    !!user && isLead !== undefined && (isLead || (schoolAccount && emailVerified));

  function applyLiveQueueDoc(
    current: Session,
    data: Record<string, unknown> | undefined,
    uid: string,
  ): Session {
    const parsed = parseQueueDoc(data);
    let next = parsed.scheduleState ? applyPublishedSchedule(current, parsed.scheduleState) : current;
    next = {
      ...next,
      queue: parsed.queue,
      activeMatch: parsed.activeMatch,
    };
    if (
      parsed.collectionMode &&
      parsed.collectionMode.updatedAt > (next.offlineUpdatedAt ?? 0)
    ) {
      next = {
        ...next,
        offline: parsed.collectionMode.offline,
        offlineUpdatedAt: parsed.collectionMode.updatedAt,
      };
    }
    const myAssignment = parsed.activeMatch?.assignments?.[uid];
    if (
      !next.offline &&
      window.location.hash !== "#pit-display" &&
      myAssignment &&
      !next.draft &&
      next.lastStartedMatchId !== parsed.activeMatch!.id
    ) {
      next = {
        ...next,
        lastStartedMatchId: parsed.activeMatch!.id,
        draft: {
          id: crypto.randomUUID(),
          mode: myAssignment.mode ?? "objective",
          eventKey: next.eventKey,
          matchId: parsed.activeMatch!.matchId,
          team: myAssignment.team,
          ownerUid: uid,
          values: {},
        },
      };
    }
    return next;
  }

  useEffect(() => {
    if (!sessionReady) return;
    const request = network ? enableNetwork(db) : disableNetwork(db);
    void request.catch(() => setMessage("Could not change Firebase network mode."));
  }, [network, sessionReady]);

  useEffect(() => {
    if (!user || !sessionReady) return;
    const currentUser = user;
    const cached = sessionRef.current?.roleCache?.[currentUser.uid];
    let cancelled = false;
    setRoleError("");
    setUsingSavedRole(!!cached);
    setIsLead(cached?.lead);

    function useSavedRole() {
      if (cancelled) return;
      if (cached) {
        setIsLead(cached.lead);
        setUsingSavedRole(true);
      } else if (currentUser.emailVerified) {
        // Verified scouts can collect locally without a role document.
        setIsLead(false);
      } else {
        setRoleError("Connect once to check this account's permissions. Local reports are safe.");
      }
    }

    if (!network) {
      useSavedRole();
      return () => { cancelled = true; };
    }

    async function checkRole() {
      try {
        const snapshot = await withTimeout(getDocFromServer(doc(db, "users", currentUser.uid)));
        if (cancelled || auth.currentUser?.uid !== currentUser.uid) return;
        const lead = snapshot.data()?.role === "lead";
        setIsLead(lead);
        setUsingSavedRole(false);
        setLastServerContact(Date.now());
        await change((current) => ({
          ...current,
          roleCache: { ...current.roleCache, [currentUser.uid]: { lead, checkedAt: Date.now() } },
        }));
      } catch {
        useSavedRole();
      }
    }
    void checkRole();
    return () => { cancelled = true; };
  }, [user, network, sessionReady, roleRetry, change]);

  useEffect(() => {
    if (!user || !sessionReady || !accountAuthorized || !network || session?.offline) return;
    const currentUid = user.uid;
    const unsubscribe = onSnapshot(
      doc(db, "queue", "test"),
      (snapshot) => {
        if (auth.currentUser?.uid !== currentUid) return;
        const fromServer = !snapshot.metadata.fromCache;
        const now = Date.now();
        if (fromServer) setLastServerContact(now);
        const data = snapshot.data();
        let openedDraft = false;
        void change((current) => {
          if (current.offline) return current;
          const next = applyLiveQueueDoc(current, data, currentUid);
          openedDraft = !current.draft && !!next.draft;
          return fromServer ? { ...next, lastSync: now } : next;
        }).then((saved) => {
          if (saved && openedDraft && window.location.hash !== "#scouting") {
            window.location.hash = "scouting";
          }
        });
      },
      (snapshotError) => {
        setMessage(snapshotError.message);
      },
    );
    return unsubscribe;
  }, [user, sessionReady, accountAuthorized, network, session?.offline, change]);

  useEffect(() => {
    if (!user || !sessionReady || !accountAuthorized || !network || session?.offline) return;
    const currentUid = user.uid;
    const unsubscribe = onSnapshot(
      collection(db, "reports"),
      (snapshot) => {
        if (auth.currentUser?.uid !== currentUid) return;
        if (snapshot.metadata.fromCache && snapshot.empty) return;
        const fromServer = !snapshot.metadata.fromCache;
        const now = Date.now();
        if (fromServer) setLastServerContact(now);
        const reports: Report[] = [];
        for (const document of snapshot.docs) {
          try {
            reports.push(validate({ ...document.data(), id: document.id }));
          } catch {
            // Skip malformed documents without blocking live sync for valid reports.
          }
        }
        const removedIds = new Set<string>();
        if (fromServer) {
          for (const docChange of snapshot.docChanges()) {
            if (docChange.type === "removed") removedIds.add(docChange.doc.id);
          }
        }
        const current = sessionRef.current;
        if (!current || current.offline) return;
        const changed = hasReportUpdates(current, reports, removedIds);
        const staleSync = fromServer && (!current.lastSync || now - current.lastSync > 5000);
        if (!changed && !staleSync) return;
        void change((latest) => {
          if (latest.offline) return latest;
          const merged = changed ? mergeDownloadedReports(latest, reports, removedIds) : latest;
          return fromServer ? { ...merged, lastSync: now } : merged;
        });
      },
      (snapshotError) => {
        setMessage(snapshotError.message);
      },
    );
    return unsubscribe;
  }, [user, sessionReady, accountAuthorized, network, session?.offline, change]);

  useEffect(() => {
    if (!user || !sessionReady || !accountAuthorized || !network || session?.offline) return;
    const currentUid = user.uid;
    let cancelled = false;

    async function pingServer() {
      if (cancelled || document.visibilityState === "hidden" || !canTransfer(currentUid)) return;
      try {
        await withTimeout(getDocFromServer(doc(db, "queue", "test")), 8000);
        if (!cancelled && auth.currentUser?.uid === currentUid) {
          setLastServerContact(Date.now());
        }
      } catch {
        // Keep lastServerContact unchanged if the server is temporarily unreachable.
      }
    }

    const interval = setInterval(() => {
      void pingServer();
    }, 30000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void pingServer();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user, sessionReady, accountAuthorized, network, session?.offline]);

  useEffect(() => {
    if (!user || !sessionReady || !accountAuthorized || !network || !session?.offline) return;
    const account = user;
    let cancelled = false;

    async function opportunisticSync() {
      if (cancelled || document.visibilityState === "hidden") return;
      await syncAll(account, { quiet: true });
    }

    void opportunisticSync();
    const interval = setInterval(() => {
      void opportunisticSync();
    }, 45000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void opportunisticSync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user, sessionReady, accountAuthorized, network, session?.offline]);

  const outboxKey = session?.outbox.join(",") ?? "";
  useEffect(() => {
    if (!user || !sessionReady || !accountAuthorized || !network || !outboxKey)
      return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const account = user;

    async function runAutoUpload() {
      const quiet = !!sessionRef.current?.offline;
      const ok = await uploadAll(account, { quiet });
      if (
        !cancelled &&
        !ok &&
        navigator.onLine &&
        (sessionRef.current?.outbox.length ?? 0) > 0
      ) {
        retryTimer = setTimeout(() => {
          if (!cancelled) void runAutoUpload();
        }, quiet ? 30000 : 15000);
      }
    }

    void runAutoUpload();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [user, sessionReady, accountAuthorized, network, session?.offline, outboxKey]);

  useEffect(() => {
  const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
    console.log(
      currentUser ? `Signed in as ${currentUser.email}` : "Signed out"
    );
    setUser(currentUser);
    setIsLead(undefined);
    setRoleError("");
    setEmailVerified(currentUser?.emailVerified ?? false);
    setMessage("");
    setUsingSavedRole(false);
    setLastServerContact(null);
  });

  return unsubscribe;
}, []);

useEffect(() => {
  if (!user || !session || saving) return;

  const name = formatPersonName(user.displayName ?? user.email);
  if (session.name === name) return;

  void change((current) => ({
    ...current,
    name,
  }));
}, [user, session, saving, change]);

  useEffect(() => {
    const update = () => setNetwork(navigator.onLine);
    const navigate = () => setTab(route());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("hashchange", navigate);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("hashchange", navigate);
    };
  }, []);

  async function handleSignOut() {
    setVerificationBusy(true);
    try {
      await signOut(auth);
      setMessage("");
    } catch {
      setMessage("Could not sign out. Try again.");
    } finally {
      setVerificationBusy(false);
    }
  }

  function canTransfer(uid: string) {
    return navigator.onLine && !!sessionRef.current && auth.currentUser?.uid === uid;
  }

  function hasReportUpdates(current: Session, incoming: Report[], removedIds?: Set<string>) {
    const pending = new Set(current.outbox);
    const existing = new Map(current.reports.map((report) => [report.id, report]));
    if (removedIds) {
      for (const id of removedIds) {
        if (!pending.has(id) && existing.has(id)) return true;
      }
    }
    for (const report of incoming) {
      if (pending.has(report.id)) continue;
      const local = existing.get(report.id);
      if (!local || local.submittedAt !== report.submittedAt) return true;
    }
    return false;
  }

  async function drainOutbox(account: User): Promise<boolean> {
    const attempted = new Set<string>();
    let firstError: unknown = null;
    while (canTransfer(account.uid)) {
      const id = sessionRef.current?.outbox.find((pendingId) => !attempted.has(pendingId));
      if (!id) break;
      attempted.add(id);
      const report = sessionRef.current?.reports.find((item) => item.id === id);
      if (!report) {
        firstError ??= new Error("A queued report is missing. Export a backup before repairing the queue.");
        continue;
      }
      const payload = report.eventKey === undefined ? { ...report, eventKey: "demo" } : report;
      try {
        await withTimeout(setDoc(doc(db, "reports", id), payload));
        setLastServerContact(Date.now());
        const saved = await change((current) => acknowledgeUpload(current, report));
        if (!saved) return false;
      } catch (uploadError) {
        firstError ??= uploadError;
      }
    }
    if (firstError) throw firstError;
    return (sessionRef.current?.outbox.length ?? 0) === 0;
  }

  async function uploadAll(account: User, opts?: { quiet?: boolean }): Promise<boolean> {
    if (transferBusy.current || !canTransfer(account.uid)) return false;
    transferBusy.current = true;
    setUploadBusy(true);
    if (!opts?.quiet) setMessage("");
    try {
      return await drainOutbox(account);
    } catch (error) {
      if (!opts?.quiet) setMessage(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      transferBusy.current = false;
      setUploadBusy(false);
    }
  }

  async function downloadAllReports(account: User) {
    // Never replace local data with an empty or partial offline cache response.
    const snapshot = await withTimeout(getDocsFromServer(collection(db, "reports")));
    if (!canTransfer(account.uid)) return;
    setLastServerContact(Date.now());
    const reports: Report[] = [];
    for (const document of snapshot.docs) {
      try {
        reports.push(validate({ ...document.data(), id: document.id }));
      } catch {
        // Skip malformed documents without blocking sync for valid reports.
      }
    }
    await change((current) => mergeDownloadedReports(current, reports));
  }

  async function pullQueue(account: User) {
    const snapshot = await withTimeout(getDocFromServer(doc(db, "queue", "test")));
    if (!canTransfer(account.uid)) return;
    setLastServerContact(Date.now());
    const data = snapshot.data();
    await change((current) => applyLiveQueueDoc(current, data, account.uid));
  }

  async function syncAll(account: User, opts?: { quiet?: boolean }) {
    if (transferBusy.current || !canTransfer(account.uid)) return;
    transferBusy.current = true;
    setUploadBusy(true);
    setDownloadBusy(true);
    if (!opts?.quiet) setMessage("");
    try {
      let firstError: unknown;
      for (const transfer of [
        () => drainOutbox(account),
        () => downloadAllReports(account),
        () => pullQueue(account),
      ]) {
        if (!canTransfer(account.uid)) break;
        try {
          await transfer();
        } catch (error) {
          // A rejected upload must not block receiving the lead's plan or mode.
          firstError ??= error;
        }
      }
      if (firstError) throw firstError;
      if (canTransfer(account.uid)) {
        const now = Date.now();
        setLastServerContact(now);
        await change((current) => ({ ...current, lastSync: now }));
      }
    } catch (error) {
      if (!opts?.quiet) setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      transferBusy.current = false;
      setUploadBusy(false);
      setDownloadBusy(false);
    }
  }

  if (user === null) {
    return <AuthPanel />;
  }

  if (user === undefined) {
    return <p>Checking sign-in…</p>;
  }
  

  

  

  if (!session)
    return (
      <main className="shell py-12">
        <h1>QuickScout V3</h1>
        <p role={error ? "alert" : "status"}>
          {error || "Opening local storage…"}
        </p>
      </main>
    );

  if (isLead === undefined) {
    return (
      <main className="mx-auto max-w-lg p-6 space-y-4">
        <h1>{roleError ? "Permissions unavailable" : "Checking permissions…"}</h1>
        {roleError && <p role="alert">{roleError}</p>}
        <div className="flex flex-wrap gap-3">
          {roleError && network && (
            <Button onClick={() => setRoleRetry((current) => current + 1)}>Retry</Button>
          )}
          <Button variant="outline" disabled={verificationBusy} onClick={() => void handleSignOut()}>
            Sign out
          </Button>
        </div>
        <p role="status">{message}</p>
      </main>
    );
  }

  if (!isLead && !/^[^@]+@student[.]csd509j[.]net$/.test(user.email ?? "")) {
    return (
      <main className="mx-auto max-w-lg p-6 space-y-4">
        <h1>Use your school account</h1>
        <Button variant="outline" onClick={() => void handleSignOut()}>Use a different account</Button>
        <p role="status">{message}</p>
      </main>
    );
  }

  if (!isLead && !emailVerified){
    return (
      <main className="mx-auto max-w-lg p-6 space-y-4">
        <h1>Verify your school email</h1>
        <p>We need to confirm that you own {user.email}.</p>


        <div className="flex flex-wrap gap-3">
        <Button
          disabled={verificationBusy}
          onClick={async () => {
            setVerificationBusy(true);
            setMessage("Sending verification email…");
            try {
              await sendEmailVerification(user);
              setMessage("Verification email sent. Check your inbox.");
            } catch {
              setMessage("Could not send the email. Try again.");
            } finally {
              setVerificationBusy(false);
            }
          }}
        >
          Send verification email
        </Button>
        <Button
          disabled={verificationBusy}
          onClick={async () => {
            setVerificationBusy(true);
            setMessage("Checking verification…");
            try {
              await reload(user);
              await user.getIdToken(true);
              setEmailVerified(user.emailVerified);
              setRoleRetry((current) => current + 1);
              setMessage(user.emailVerified ? "" : "Email is not verified yet.");
            } catch {
              setMessage("Could not check verification. Try again.");
            } finally {
              setVerificationBusy(false);
            }
          }}
        >
          I've verified
        </Button>
        <Button
          disabled={verificationBusy}
          onClick={() => void handleSignOut()}
        >
          Cancel
        </Button>


        </div>

        <p role="status">{message}</p>
      </main>
    );
  }

  const page = tab.split(":")[0];
  const navigate = (page: string) => {
    window.location.hash = page;
  };
  const event = source.event;
  return (
    <div className={`app-frame${page === "pit-display" ? " pit-view" : ""}`}>
      <SuccessFeedback />
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {[
          { id: "scouting", label: "Scout", icon: ClipboardList },
          { id: "matches", label: "Matches", icon: CalendarDays },
          { id: "dashboard", label: "Overview", icon: LayoutDashboard },
        ].map(({ id, label, icon: Icon }) => (
          <a key={id} href={`#${id}`} aria-current={page === id ? "page" : undefined} onClick={() => setMenuOpen(false)}>
            <Icon size={21} /><span>{label}</span>
          </a>
        ))}
        <button aria-current={!["scouting", "matches", "dashboard"].includes(page) ? "page" : undefined} aria-expanded={menuOpen} aria-controls="mobile-menu" onClick={() => setMenuOpen(!menuOpen)}>
          <Menu size={21} /><span>More</span>
        </button>
      </nav>
      {menuOpen && <div ref={menuRef} role="dialog" aria-modal="true" aria-label="More pages" className="mobile-menu" id="mobile-menu">
        <div className="flex items-center justify-between"><strong>QuickScout</strong>
          <Button variant="ghost" aria-label="Close menu" onClick={() => setMenuOpen(false)}><X /></Button>
        </div>
        <nav aria-label="More pages">{tabs.filter(item => !["dashboard", "scouting", "matches"].includes(item.id) && (item.id !== "lead" || isLead)).map(item => (
          <a key={item.id} href={`#${item.id}`} aria-current={page === item.id ? "page" : undefined} onClick={() => setMenuOpen(false)}>{item.label}</a>
        ))}</nav>
        <p>{formatPersonName(user.displayName ?? user.email)}</p>
        <Button variant="outline" onClick={() => { setMenuOpen(false); void handleSignOut(); }}>Sign out</Button>
      </div>}
      <header className="app-nav">
        <a href="#dashboard" className="brand">
          QuickScout <span>V3</span>
        </a>
        <nav aria-label="Main navigation">
          {tabs
            .filter((item) => item.id !== "lead" || isLead)
            .map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={page === item.id ? "page" : undefined}
              >
                {item.label}
                {item.id === "scouting" && session.draft && (
                  <i aria-label="Draft in progress" />
                )}
              </a>
            ))}
        </nav>
      </header>
      <div className="app-main">
        <header className="app-header">
          <div>
            <p className="eyebrow">
              Team {session.homeTeam}
            </p>
            <h1>{event?.name ?? "Demo event"}</h1>
          </div>

          <div className="account-control">
           <span>{formatPersonName(user.displayName ?? user.email)}</span>
          <Button
          variant="outline"
          disabled={verificationBusy}
          onClick={() => void handleSignOut()}
        >
          Sign out
        </Button>
        </div>

        </header>
        <details className="status-strip">
          <summary className="shell status-summary">
            {session.outbox.length ? `${session.outbox.length} report${session.outbox.length === 1 ? "" : "s"} waiting to upload` : "No reports waiting to upload"}
            <span>{network ? "Network available" : "No network"}</span>
          </summary>
          <div className="shell status-content">
            <span className={network ? "text-sky-300" : "text-amber-300"}>
              {network ? <Wifi size={15} /> : <WifiOff size={15} />}
              {network ? "Network available" : "No network"}
            </span>
            <span>Firebase: {!network ? "no network" : lastServerContact
              ? `last reached ${new Date(lastServerContact).toLocaleTimeString()}`
              : session.offline ? "background / spotty" : "not checked"}</span>
            {usingSavedRole && <span>Using saved permissions</span>}

            <span>
              Last sync:{" "}
              {session.lastSync
                ? new Date(session.lastSync).toLocaleString()
                : "never"}
            </span>
            <span className="pending-count">
              {session.outbox.length} pending
            </span>
            <strong
              className={
                session.offline ? "text-amber-300" : "text-muted-foreground"
              }
            >
              {session.offline ? "Offline collection" : "Online collection"}
            </strong>
          </div>
          <div className="event-freshness">
            <span>
              {event?.updatedAt
                ? `TBA cache updated ${new Date(event.updatedAt).toLocaleString()}`
                : "Demo schedule"}
              {event?.warnings.map((warning) => `, ${warning}`)}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={
                source.loading ||
                saving ||
                !network ||
                session.eventKey === "demo"
              }
              onClick={() => void source.refresh()}
            >
              <RefreshCw size={14} />
              {source.loading ? "Refreshing…" : "Refresh TBA"}
            </Button>
          </div>
        </details>
        <main className="shell app-content">

          {error && (
            <div role="alert" className="notice border-red-400 text-red-300">
              {error}
            </div>
          )}
          {source.error && page !== "lead" && (
            <div role="alert" className="notice text-amber-300">
              {source.error}
            </div>
          )}
          <Suspense fallback={<p className="empty">Opening page…</p>}>
            {page === "dashboard" && (
              <Dashboard session={session} navigate={navigate} />
            )}
            {page === "scouting" && (
              <Scouting
                session={session}
                change={change}
                saving={saving}
                user={user.uid}
                isLead={isLead}
                network={network}
                onServerContact={() => setLastServerContact(Date.now())}
              />
            )}
            {page === "pit" && (
              <Scouting
                key="pit"
                session={session}
                change={change}
                saving={saving}
                pit
                user={user.uid}
                isLead={isLead}
                network={network}
                onServerContact={() => setLastServerContact(Date.now())}
              />
            )}
            {page === "matches" && <Matches session={session} />}
            {page === "analytics" && (
              <Analytics
                key={tab}
                session={session}
                change={change}
                saving={saving}
                initialTeam={tab.split(":")[1] ?? ""}
                isLead={isLead}
                network={network}
                onServerContact={() => setLastServerContact(Date.now())}
              />
            )}
            {page === "opr" && (
              <OPR
                session={session}
                change={change}
                isLead={isLead}
                network={network}
                onServerContact={() => setLastServerContact(Date.now())}
                navigate={navigate}
              />
            )}
            {page === "leaderboard" && <Leaderboard session={session} />}
            {page === "pit-display" && (
              <PitDisplay session={session} change={change} network={network} />
            )}
            {page === "lead" && (  isLead ? (
              <Lead
                session={session}
                change={change}
                source={source}
                network={network}
                saving={saving}
                user={user.uid}
                onServerContact={() => setLastServerContact(Date.now())}
                onOpenScan={() => setScanOpen(true)}
              />
            ) : (<BrosNotLead></BrosNotLead>)
            )}
          </Suspense>
          <details className="report-tools">
            <summary>Reports on this device ({session.reports.length}){saving ? " Saving…" : ""}</summary>
            <div className="backup-strip">
            <div className="flex flex-wrap gap-2">
              <Button
                variant={confirmDeleteLocal ? "destructive" : "outline"}
                disabled={!session.reports.length || saving || uploadBusy || downloadBusy}
                onClick={async () => {
                  if (!confirmDeleteLocal) {
                    setConfirmDeleteLocal(true);
                    return;
                  }
                  setConfirmDeleteLocal(false);
                  setUploadBusy(true);
                  const saved = await change((current) => ({
                    ...current,
                    reports: [],
                    outbox: [],
                  }));

                  setMessage(saved ? "Deleted local reports." : "Could not delete local reports.");
                  setUploadBusy(false);
                }}
              >
                <X />
                {confirmDeleteLocal ? "Confirm delete local reports" : "Delete local reports"}
              </Button>
              {confirmDeleteLocal && (
                <Button
                  variant="ghost"
                  onClick={() => setConfirmDeleteLocal(false)}
                >
                  Cancel
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!session.reports.length || saving}
                onClick={() => {
                  download(
                    `quickscout-${session.scoutId.slice(0, 8)}.json`,
                    JSON.stringify(
                      { schemaVersion: 1, reports: session.reports },
                      null,
                      2,
                    ),
                  );
                  setMessage("Backup exported. Upload status is unchanged.");
                }}
              >
                <ArrowDownToLine />
                Export local backup
              </Button>
              <Button
                variant="outline"
                disabled={!session.outbox.length || uploadBusy || downloadBusy || !network}
                onClick={() => {
                  void uploadAll(user);
                }}
              >
                {uploadBusy
                  ? "Uploading…"
                  : session.outbox.length
                    ? `Sync ${session.outbox.length} pending reports`
                    : "All reports synced"}
              </Button>
              <Button
                variant={shareOpen ? "secondary" : "outline"}
                aria-expanded={shareOpen}
                onClick={() => {
                  setScanOpen(false);
                  setShareOpen((open) => !open);
                }}
              >
                <QrCode size={16} />
                Share reports offline
              </Button>
              <Button
                variant={scanOpen ? "secondary" : "outline"}
                aria-expanded={scanOpen}
                onClick={() => {
                  setShareOpen(false);
                  setScanOpen((open) => !open);
                }}
              >
                <ScanLine size={16} />
                Scan reports offline
              </Button>
            </div>
            {message && (
              <p className="w-full" role="status">
                {message}
              </p>
            )}
            </div>
          </details>
          {shareOpen && (
            <OfflineShareCard session={session} onClose={() => setShareOpen(false)} />
          )}
          {scanOpen && (
            <Suspense fallback={null}>
              <OfflineScanCard
                session={session}
                change={change}
                userUid={user.uid}
                isLead={!!isLead}
                onClose={() => setScanOpen(false)}
              />
            </Suspense>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
           
           
            
          </div>
          
        </main>
      </div>
    </div>
  );
}
