import { useState } from "react";
import { Button } from "./ui/button";
import { createUserWithEmailAndPassword, sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import { auth } from "../lib/firebase";

export default function AuthPanel() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [leadLogin, setLeadLogin] = useState(false);

  function schoolEmail() {
    const address = email.trim().toLowerCase();
    if (!address.endsWith("@student.csd509j.net")) {
      setMessage("Use your school email.");
      return null;
    }
    return address;
  }

  async function createAccount() {
    const address = schoolEmail();
    if (!address) return;
    setBusy(true);
    setMessage("");
    try {
      await createUserWithEmailAndPassword(auth, address, password);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    setBusy(true);
    setMessage("");
    try {
      await signInWithEmailAndPassword(
        auth,
        leadLogin ? "scout.lead.955@student.csd509j.net" : email.trim().toLowerCase(),
        password,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    const address = schoolEmail();
    if (!address) return;
    setBusy(true);
    setMessage("Sending reset email…");
    try {
      await sendPasswordResetEmail(auth, address);
      setMessage("If an account exists for this email, check your inbox for a reset link.");
    } catch {
      setMessage("Failed to send reset message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex justify-end p-4 sm:p-6">
        <Button type="button" variant="outline" disabled={busy} onClick={() => {
          setLeadLogin((current) => !current);
          setEmail("");
          setPassword("");
          setMessage("");
        }}>
          {leadLogin ? "Scout login" : "Lead login"}
        </Button>
      </div>
      <form className="mx-auto max-w-lg p-6 space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void signIn();
      }}>
        <h3>{leadLogin ? "Lead sign-in" : "Scout account"}</h3>
        {!leadLogin && (
          <label className="block">
            School email
            <input className="field" type="email" autoComplete="email" disabled={busy}
              value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
        )}
        <label className="block">
          QuickScout password
          <input className="field" type="password" autoComplete="current-password" disabled={busy}
            value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-3">
          {!leadLogin && <Button type="button" disabled={busy} onClick={() => void createAccount()}>Create account</Button>}
          <Button type="submit" variant="outline" disabled={busy}>Sign in</Button>
          {!leadLogin && <Button type="button" variant="outline" disabled={busy} onClick={() => void resetPassword()}>Forgot password?</Button>}
        </div>
        {message && <p role="status">{message}</p>}
      </form>
    </>
  );
}
