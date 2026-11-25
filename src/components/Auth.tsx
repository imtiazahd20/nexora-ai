"use client";

import { useEffect, useState } from "react";
import { BrainCircuit, Loader2, LogIn, ShieldCheck, Sparkles } from "lucide-react";
import { sendJson } from "@/lib/client/api";
import { InlineError, Squiggle, Sticker, Watermark } from "@/components/ui";

/** Sign-in for returning people, or first-time setup that creates the first admin. */
export default function Auth({ needsSetup, setupCodeRequired = false, onDone }: { needsSetup: boolean; setupCodeRequired?: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  useEffect(() => { try { setInviteToken(new URLSearchParams(window.location.search).get("invite") || ""); } catch { /* no query string */ } }, []);
  const joining = Boolean(inviteToken) && !needsSetup;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (joining) { await sendJson("/api/auth/invite", { token: inviteToken, password }); window.history.replaceState(null, "", window.location.pathname + window.location.hash); }
      else if (needsSetup) await sendJson("/api/auth/setup", { name, email, password, setupCode });
      else await sendJson("/api/auth/login", { email, password });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally { setBusy(false); }
  }

  return (
    <main className="app-shell light auth-shell">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand"><div className="brand-mark"><BrainCircuit size={21} /></div>
          <div className="brand-name">NEXORA<span>AI</span><small>your company brain</small></div></div>
        <Sticker tone={needsSetup || joining ? "yellow" : "blue"}><Sparkles size={13} />{needsSetup ? "First-time setup" : joining ? "You're invited" : "Welcome back"}</Sticker>
        <h1 id="auth-title">{needsSetup ? "Create your admin account" : joining ? "Choose your password" : "Sign in to NEXORA"}</h1>
        <p>{joining ? "Your admin invited you to this workspace. Choose a password and you are in." : needsSetup
          ? "You are the first person here, so you become the workspace admin. You can add teammates and choose their roles afterwards."
          : "Use the email and password your workspace admin gave you."}</p>
        <form onSubmit={submit}>
          {needsSetup && (<>
            <label className="field-label" htmlFor="auth-name">Your name</label>
            <input id="auth-name" className="form-input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Sara Ahmed" required />
          </>)}
          {!joining && (<>
          <label className="field-label" htmlFor="auth-email">Email</label>
          <input id="auth-email" className="form-input" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required />
          </>)}
          <label className="field-label" htmlFor="auth-pass">Password {(needsSetup || joining) && <span className="char-count">8+ characters</span>}</label>
          <input id="auth-pass" className="form-input" type="password" autoComplete={needsSetup || joining ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} required minLength={needsSetup || joining ? 8 : 1} />
          {needsSetup && setupCodeRequired && (<>
            <label className="field-label" htmlFor="auth-code">Setup code <span className="char-count">set by whoever deployed this</span></label>
            <input id="auth-code" className="form-input" type="password" autoComplete="off" value={setupCode} onChange={e => setSetupCode(e.target.value)} required />
          </>)}
          <InlineError message={error} />
          <button className="primary-btn auth-submit" disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />} {needsSetup ? "Create account and start" : joining ? "Set password and join" : "Sign in"}
          </button>
        </form>
        <div className="modal-hint"><ShieldCheck size={14} /> Passwords are stored as salted hashes on this computer. Single sign-on (SSO) with your company identity provider is planned.</div>
        <Squiggle className="auth-doodle" />
      </section>
      <Watermark />
    </main>
  );
}
