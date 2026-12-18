import { useEffect, useState } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import { withTimeout } from "./sync";
import type { Session } from "./model";
import type { ChangeSession } from "./use-session";

export type IntegrationKeys = { tbaApiKey: string; nexusApiKey: string };
const fields = ["tbaApiKey", "nexusApiKey"] as const;

export function receiveIntegrationKeys(session: Session, data: Record<string, unknown> | undefined): Session {
  // Migrate an existing lead device once; a shared document always wins over old caches.
  if (!data) {
    const changes = { ...session.integrationKeyChanges };
    for (const field of fields) if (session[field] && changes[field] === undefined) changes[field] = session[field];
    return { ...session, integrationKeyChanges: changes };
  }
  const next = { ...session };
  for (const field of fields) {
    if (session.integrationKeyChanges?.[field] === undefined) next[field] = typeof data[field] === "string" ? data[field] as string : "";
  }
  return next;
}

export function acknowledgeIntegrationKeys(session: Session, sent: Partial<IntegrationKeys>): Session {
  const changes = { ...session.integrationKeyChanges };
  for (const field of fields) if (changes[field] === sent[field]) delete changes[field];
  return { ...session, integrationKeyChanges: changes };
}

export function useIntegrationKeys(session: Session | null, change: ChangeSession, network: boolean, leadUid?: string) {
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [retry, setRetry] = useState(0);
  const pending = JSON.stringify(session?.integrationKeyChanges ?? {});
  useEffect(() => {
    setReady(false);
    setError("");
    if (!leadUid || !network) return;
    let cancelled = false;
    const unsubscribe = onSnapshot(doc(db, "leadSettings", "integrations"), { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache || cancelled) return;
      void change(current => cancelled ? current : receiveIntegrationKeys(current, snapshot.data()))
        .then(saved => { if (!cancelled && saved) setReady(true); });
    }, () => {
      if (!cancelled) setError("Couldn’t read shared keys. Check the leadSettings Firestore rule; saved device keys still work.");
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [leadUid, network, change, retry]);

  useEffect(() => {
    if (!leadUid || !network || !ready) return;
    const sent: Partial<IntegrationKeys> = JSON.parse(pending);
    const changedFields = Object.keys(sent);
    if (!changedFields.length) return;
    let cancelled = false;
    void withTimeout(setDoc(doc(db, "leadSettings", "integrations"), sent, { mergeFields: changedFields }))
      .then(async () => {
        if (!cancelled) {
          setError("");
          await change(current => acknowledgeIntegrationKeys(current, sent));
        }
      })
      .catch(() => { if (!cancelled) setError("Keys saved on this device but not shared yet. Check your connection and the leadSettings Firestore rule."); });
    return () => { cancelled = true; };
  }, [leadUid, network, ready, pending, change, retry]);

  async function save(field: keyof IntegrationKeys, value: string) {
    if (!leadUid) return false;
    const key = value.trim();
    return change(current => current[field] === key ? current : ({
      ...current, [field]: key, integrationKeyChanges: { ...current.integrationKeyChanges, [field]: key },
    }));
  }
  return { save, error, pending: Object.keys(session?.integrationKeyChanges ?? {}).length > 0, retry: () => setRetry(value => value + 1) };
}
export type IntegrationKeySource = ReturnType<typeof useIntegrationKeys>;
