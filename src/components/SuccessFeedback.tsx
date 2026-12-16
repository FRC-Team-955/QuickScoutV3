import { useEffect, useState } from "react";
import { Check } from "lucide-react";

export function showSuccess(message: string) {
  window.dispatchEvent(new CustomEvent("quickscout:success", { detail: message }));
}

export default function SuccessFeedback() {
  const [notice, setNotice] = useState<{ message: string; id: number } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const receive = (event: Event) => {
      clearTimeout(timer);
      setNotice({ message: (event as CustomEvent<string>).detail, id: Date.now() });
      timer = setTimeout(() => setNotice(null), 1500);
    };
    window.addEventListener("quickscout:success", receive);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("quickscout:success", receive);
    };
  }, []);
  return <div role="status" aria-live="polite" aria-atomic="true">
    {notice && <div key={notice.id} className="success-feedback">
      <span className="success-check"><Check size={64} strokeWidth={3} /></span>
      <strong>{notice.message}</strong>
    </div>}
  </div>;
}
