"use client";

import { useEffect, useState } from "react";
import { Bot, BrainCircuit, FileText, Globe, LifeBuoy, Loader2, LogIn, ShieldCheck, Sparkles, Workflow } from "lucide-react";
import { sendJson } from "@/lib/client/api";
import { InlineError, Squiggle, Sticker, Watermark } from "@/components/ui";

/** The playful left side of the sign-in page: one small demo of what NEXORA does. Decorative only. */
function Showcase() {
  return (
    <aside className="auth-showcase" aria-label="About NEXORA AI">
      <p className="showcase-note">no more digging through folders</p>
      <h2>Ask your company <em>anything.</em></h2>
      <p className="showcase-desc">NEXORA AI gives your team one place to get answers, starting from your own documents. Upload policies and notes, then chat, run task agents, automate workflows, handle service desk requests and add a chat widget to your website, with roles, approvals and an audit log keeping you in control.</p>
      <div className="demo-chat" aria-hidden="true">
        <span className="demo-tag">example</span>
        <div className="demo-q">What&apos;s our hotel limit for business trips?</div>
        <div className="demo-a">
          <span className="demo-line l1">180 USD per night.</span>
          <span className="demo-line l2">Above that, a manager approves.</span>
          <span className="demo-source"><FileText size={13} /> Travel policy.pdf</span>
        </div>
      </div>
      <div className="showcase-chips">
        <span className="chip c1"><Bot size={15} /> Agents</span>
        <span className="chip c2"><Workflow size={15} /> Workflows</span>
        <span className="chip c3"><LifeBuoy size={15} /> Service desk</span>
        <span className="chip c4"><Globe size={15} /> Website chat</span>
      </div>
      <p className="showcase-foot"><ShieldCheck size={15} /> Your documents come first, with sources. If they don&apos;t cover it, NEXORA says so and uses general AI knowledge.</p>
    </aside>
  );
}

/** Sign-in for returning people, or first-time setup that creates the first admin. */
export default function Auth({ needsSetup, setupCodeRequired = false, signupOpen = false, googleEnabled = false, onDone }: { needsSetup: boolean; setupCodeRequired?: boolean; signupOpen?: boolean; googleEnabled?: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      setInviteToken(q.get("invite") || "");
      const e = q.get("auth_error");
      if (e) { setError(e === "google_off" ? "Google sign-in is not turned on." : e); window.history.replaceState(null, "", window.location.pathname + window.location.hash); }
    } catch { /* no query string */ }
  }, []);
  const joining = Boolean(inviteToken) && !needsSetup;
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const signingUp = mode === "signup" && signupOpen && !needsSetup && !joining;
  const newAccount = needsSetup || joining || signingUp; // the password is being created, not just typed

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (joining) { await sendJson("/api/auth/invite", { token: inviteToken, password }); window.history.replaceState(null, "", window.location.pathname + window.location.hash); }
      else if (needsSetup) await sendJson("/api/auth/setup", { name, email, password, setupCode });
      else if (signingUp) await sendJson("/api/auth/signup", { name, email, password });
      else await sendJson("/api/auth/login", { email, password });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : signingUp ? "Could not create the account." : "Could not sign in.");
    } finally { setBusy(false); }
  }

  return (
    <main className="app-shell light auth-shell">
      <div className="auth-split">
      <Showcase />
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand"><div className="brand-mark"><BrainCircuit size={21} /></div>
          <div className="brand-name">NEXORA<span>AI</span><small>your company brain</small></div></div>
        <Sticker tone={needsSetup || joining || signingUp ? "yellow" : "blue"}><Sparkles size={13} />{needsSetup ? "First-time setup" : joining ? "You're invited" : signingUp ? "New here" : "Welcome back"}</Sticker>
        <h1 id="auth-title">{needsSetup ? "Create your admin account" : joining ? "Choose your password" : signingUp ? "Create your account" : "Sign in to NEXORA"}</h1>
        <p>{joining ? "Your admin invited you to this workspace. Choose a password and you are in." : needsSetup
          ? "You are the first person here, so you become the workspace admin. You can add teammates and choose their roles afterwards."
          : signingUp ? "Sign up to start as a Viewer: you can ask questions and read shared documents. An admin can give you more access later."
          : "Use the email and password your workspace admin gave you."}</p>
        <form onSubmit={submit}>
          {(needsSetup || signingUp) && (<>
            <label className="field-label" htmlFor="auth-name">Your name</label>
            <input id="auth-name" className="form-input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Sara Ahmed" required />
          </>)}
          {!joining && (<>
          <label className="field-label" htmlFor="auth-email">Email</label>
          <input id="auth-email" className="form-input" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required />
          </>)}
          <label className="field-label" htmlFor="auth-pass">Password {newAccount && <span className="char-count">8+ characters</span>}</label>
          <input id="auth-pass" className="form-input" type="password" autoComplete={newAccount ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} required minLength={newAccount ? 8 : 1} />
          {needsSetup && setupCodeRequired && (<>
            <label className="field-label" htmlFor="auth-code">Setup code <span className="char-count">set by whoever deployed this</span></label>
            <input id="auth-code" className="form-input" type="password" autoComplete="off" value={setupCode} onChange={e => setSetupCode(e.target.value)} required />
          </>)}
          <InlineError message={error} />
          <button className="primary-btn auth-submit" disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />} {needsSetup ? "Create account and start" : joining ? "Set password and join" : signingUp ? "Sign up" : "Sign in"}
          </button>
        </form>
        {googleEnabled && !needsSetup && !joining && (<>
          <div className="auth-or"><span>or</span></div>
          <a className="google-btn" href="/api/auth/google"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg> Continue with Google</a>
        </>)}
        {signupOpen && !needsSetup && !joining && (
          <p className="auth-switch">{signingUp ? "Already have an account?" : "New to NEXORA?"}{" "}
            <button type="button" className="text-btn" onClick={() => { setMode(signingUp ? "signin" : "signup"); setError(""); }}>{signingUp ? "Sign in" : "Create an account"}</button></p>)}
        <div className="modal-hint"><ShieldCheck size={14} /> Passwords are stored as salted hashes on this computer. {googleEnabled ? "You can also sign in with your Google account." : "Sign in with Google can be turned on by your admin."}</div>
        <Squiggle className="auth-doodle" />
      </section>
      </div>
      <Watermark />
    </main>
  );
}
