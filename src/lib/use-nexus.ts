import { useCallback, useEffect, useRef, useState } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import { fetchNexus, parseNexus } from "./nexus";
import type { Session } from "./model";
import type { ChangeSession } from "./use-session";
import { withTimeout } from "./sync";

// Only lead contacts Nexus. Everyone else receives public queue data through Firebase.
export function useNexus(session: Session | null, change: ChangeSession, network: boolean, authorized: boolean, isLead: boolean) {
  const eventKey = session?.eventKey ?? "demo";
  const nexusKey = session?.nexusKeys[eventKey] || eventKey;
  const apiKey = session?.nexusApiKey || import.meta.env.VITE_NEXUS_API_KEY;
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const enabled = network && authorized && isLead && !!apiKey && eventKey !== "demo";

  useEffect(() => {
    if (!network || !authorized) return;
    return onSnapshot(doc(db, "events", eventKey), snapshot => {
      const status = parseNexus(snapshot.data()?.nexus);
      if (status) void change(current => ({ ...current, nexus: { ...current.nexus, [eventKey]: status } }));
    }, error => setError(error.message));
  }, [eventKey, network, authorized, change]);

  const refresh = useCallback(async () => {
    if (!enabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const status = await fetchNexus(nexusKey, controller.signal, apiKey);
      if (!controller.signal.aborted) await withTimeout(setDoc(doc(db, "events", eventKey), { nexus: status }, { mergeFields: ["nexus"] }));
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(timer);
      if (request.current === controller) { request.current = null; setLoading(false); }
    }
  }, [enabled, eventKey, nexusKey, apiKey]);

  useEffect(() => {
    setError("");
    if (!enabled) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => {
      clearInterval(timer);
      request.current?.abort();
      request.current = null;
      setLoading(false);
    };
  }, [enabled, refresh]);
  return { error, loading, refresh, hasApiKey: !!apiKey };
}
export type NexusSource = ReturnType<typeof useNexus>;
