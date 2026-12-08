"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Analytics from "@/components/pages/Analytics";
import { Activity, Check, Database, FileWarning, KeyRound, Loader2, Lock, Mail, ShieldAlert, ShieldCheck, Trash2, UserCheck, UserPlus, X } from "lucide-react";
import { api, prettyDateTime, remove, sendJson } from "@/lib/client/api";
import { ROLES, ROLE_HELP, ROLE_LABEL, type Role } from "@/lib/permissions";
import type { AuditEvent, Member } from "@/lib/types";
import { CopyButton, Empty, InlineError, PageIntro, StatusBadge } from "@/components/ui";
import type { AppContext } from "@/components/App";
import WidgetSettings from "@/components/pages/WidgetSettings";

type Control = { icon: ReactNode; title: string; status: "Implemented" | "Prototype" | "Planned"; text: string };
const CONTROLS: Control[] = [
  { icon: <KeyRound />, title: "Credential security", status: "Implemented", text: "The AI provider key is read only by server code (enforced at build time) and is never sent to the browser or returned by any API." },
  { icon: <UserCheck />, title: "Sign-in & sessions", status: "Implemented", text: "Email + password sign-in with salted scrypt hashes, secure session cookies and sign-in throttling. Company SSO (SAML / OIDC) is still planned." },
  { icon: <ShieldCheck />, title: "Roles (RBAC)", status: "Implemented", text: "Viewer, Editor and Admin roles are enforced on the server for every action, not just hidden in the screen." },
  { icon: <Database />, title: "Workspace isolation", status: "Implemented", text: "Every record belongs to a workspace and every query filters by it, so one workspace can never read another's data. Verified by tests." },
  { icon: <Lock />, title: "Permission-aware search", status: "Implemented", text: "Documents carry an access level. Search, chat, agents and teams only use documents the caller's role may open." },
  { icon: <Check />, title: "Human approvals", status: "Implemented", text: "Actions in connected tools always wait in the Approvals inbox for an admin. Rejections stop the workflow." },
  { icon: <Activity />, title: "Audit log", status: "Implemented", text: "Sign-ins, uploads, connector changes, runs and every approval decision are recorded with who and when (150 most recent shown)." },
  { icon: <ShieldAlert />, title: "Prompt-injection guardrails", status: "Implemented", text: "Document text is passed to the AI as untrusted reference material. Instructions found inside documents are ignored." },
  { icon: <FileWarning />, title: "Upload checks", status: "Prototype", text: "File type and 12 MB limits are enforced. Malware scanning and retention policies are still required for production." },
  { icon: <Lock />, title: "Encryption, backups & key management", status: "Prototype", text: "Admins can download a backup file of the workspace. Encryption at rest, managed keys and deletion workflows are still planned. Data is currently stored unencrypted in local SQLite." }
];

type Tab = "controls" | "team" | "ai" | "memory" | "usage" | "audit" | "web";

export default function Governance({ ctx }: { ctx: AppContext }) {
  const ai = ctx.stats.ai;
  const isAdmin = ctx.can("manage");
  const [tab, setTab] = useState<Tab>("controls");
  return (
    <div className="page-stack">
      <PageIntro eyebrow="Trust & control" tone="lime" title="Governance" text="Who can do what, what the AI may see, and a record of everything that happened." />
      <div className="tabs" role="tablist" aria-label="Governance sections">
        {([["controls", "Controls"], ["team", "Team & roles"], ["ai", "AI settings"], ["memory", "Company memory"], ["usage", "Usage & cost"], ["web", "Website chat"], ["audit", "Audit log"]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={`tab ${tab === id ? "on" : ""}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === "controls" && (<>
        <div className="governance-hero">
          <div className="governance-shield"><ShieldCheck size={29} /></div>
          <div><h2>Built for responsible AI.</h2>
            <p>NEXORA keeps model credentials on the server, separates workspaces, limits what each role can see and do, and treats uploaded text as untrusted. AI provider: <strong>{ai.configured ? `${ai.provider} · ${ai.model}` : "not connected"}</strong>.</p></div>
        </div>
        <div className="governance-grid">
          {CONTROLS.map(c => (
            <div className="governance-card" key={c.title}>
              <div className="gov-card-top"><div className="gov-icon">{c.icon}</div><StatusBadge status={c.status} /></div>
              <strong>{c.title}</strong><p>{c.text}</p>
            </div>
          ))}
        </div>
        <div className="warning-strip"><ShieldCheck size={17} /><span><strong>Before real company data:</strong> this is a prototype. Keep it on your own computer, do not expose it to the internet, and avoid regulated or highly confidential documents until SSO, encryption and a security review are done.</span></div>
        {isAdmin && (
          <div className="panel backup-panel">
            <div className="panel-head"><div><h3>Back up your workspace</h3><p>Download one file with your documents, agents, automations, schedules, company memory, tickets and settings. Keep it somewhere safe: it contains your company text. People&apos;s accounts, passwords and connected-tool tokens are never included.</p></div></div>
            <a className="primary-btn" href="/api/export" download>Download backup (JSON)</a>
          </div>)}
        {ctx.session.isSuperAdmin && <SignOutAll ctx={ctx} />}
      </>)}
      {tab === "team" && <TeamTab ctx={ctx} isAdmin={isAdmin} />}
      {tab === "ai" && <AiSettingsTab ctx={ctx} isAdmin={isAdmin} />}
      {tab === "memory" && <MemoryTab ctx={ctx} isAdmin={isAdmin} />}
      {tab === "usage" && (isAdmin ? <Analytics /> : <p className="muted-note">Only admins can see usage and cost.</p>)}
      {tab === "web" && (isAdmin ? <WidgetSettings ctx={ctx} /> : <p className="muted-note">Only admins can manage the website chat.</p>)}
      {tab === "audit" && <AuditTab isAdmin={isAdmin} />}
    </div>
  );
}

function SignOutAll({ ctx }: { ctx: AppContext }) {
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!window.confirm("Sign out everyone except you? They can sign in again straight away. Nothing is deleted.")) return;
    setBusy(true);
    try { const r = await sendJson<{ ended: number }>("/api/auth/signout-all", {}); ctx.notify(r.ended ? `Signed out ${r.ended} sign-in${r.ended === 1 ? "" : "s"}.` : "Nobody else was signed in."); }
    catch (e) { ctx.notify(e instanceof Error ? e.message : "Could not sign everyone out."); }
    finally { setBusy(false); }
  }
  return (
    <div className="panel backup-panel">
      <div className="panel-head"><div><h3>Sign everyone out</h3><p>Only you (the super admin) see this. It ends every other person&apos;s sign-in right now. Accounts and data stay as they are, and people can sign in again immediately. Everyone except you is also signed out automatically every day at 12:00 AM Dhaka time.</p></div></div>
      <button className="primary-btn" disabled={busy} onClick={run}>{busy ? "Signing out…" : "Sign out everyone except me"}</button>
    </div>
  );
}

function TeamTab({ ctx, isAdmin }: { ctx: AppContext; isAdmin: boolean }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "editor" as Role });
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<{ link?: string; note: string } | null>(null);

  const load = useCallback(async () => { try { setMembers(await api<Member[]>("/api/team")); } catch (e) { setError(e instanceof Error ? e.message : "Could not load the team."); } }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]); // keeps the green / orange sign-in status fresh

  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const res = await sendJson<{ emailed: boolean; emailError?: string; inviteLink?: string; mailConfigured: boolean }>("/api/team", form);
      setForm({ name: "", email: "", password: "", role: "editor" }); await load();
      if (res.emailed) ctx.notify("Person added. An invitation email was sent.");
      else { ctx.notify("Person added."); setInvite({ link: res.inviteLink, note: res.emailError || (res.mailConfigured ? "" : "Email is not set up yet, so nothing was emailed.") }); }
    }
    catch (err) { setError(err instanceof Error ? err.message : "Could not add the person."); }
    finally { setBusy(false); }
  }
  async function patch(userId: string, body: object) {
    setError("");
    try { const r = await sendJson<{ resetLink?: string }>("/api/team", { userId, ...body }, "PATCH"); await load(); if (r.resetLink) setInvite({ link: r.resetLink, note: "Password reset ready." }); } catch (err) { setError(err instanceof Error ? err.message : "Could not update."); }
  }
  async function del(m: Member) {
    if (!confirm(`Remove ${m.name} from this workspace?`)) return;
    try { await remove(`/api/team?userId=${encodeURIComponent(m.id)}`); await load(); ctx.notify("Person removed."); } catch (err) { setError(err instanceof Error ? err.message : "Could not remove."); }
  }

  return (<>
    <InlineError message={error} onDismiss={() => setError("")} />
    {invite && (invite.link || invite.note) && (
      <div className="info-strip"><Mail size={17} /><span>{invite.note} {invite.link && <>Send this one-time link to the person (valid 7 days): <code style={{ wordBreak: "break-all" }}>{invite.link}</code> <CopyButton text={invite.link} label="Copy link" /></>}</span>
        <button className="icon-btn" onClick={() => setInvite(null)} aria-label="Dismiss"><X size={15} /></button></div>
    )}
    <div className="role-legend">{ROLES.map(r => <div key={r} className="role-card"><strong>{ROLE_LABEL[r]}</strong><p>{ROLE_HELP[r]}</p></div>)}</div>
    <div className="panel">
      <div className="panel-head"><div><h3>People in this workspace <span className="count-badge">{members?.length ?? 0}</span></h3><p>{isAdmin ? "Change roles, pause access or remove people." : "Only an admin can change this list."}</p></div></div>
      {!members ? <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Person</th><th>Role</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{members.map(m => (
            <tr key={m.id}>
              <td><strong>{m.name}</strong>{m.id === ctx.session.user?.id && <span className="you-tag">you</span>}<div className="cell-sub">{m.email}</div></td>
              <td>{m.superAdmin ? <span className="super-tag">Super Admin</span> : isAdmin ? <select className="form-input role-select" aria-label={`Role for ${m.name}`} value={m.role} onChange={e => patch(m.id, { role: e.target.value })}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select> : ROLE_LABEL[m.role]}</td>
              <td>{!m.active ? <span className="status-planned">paused</span> : m.signedIn ? <span className="status-implemented">active</span> : <span className="status-away">signed out</span>}</td>
              <td className="row-actions">{isAdmin && !m.superAdmin && m.id !== ctx.session.user?.id && (<>
                <button className="text-btn" onClick={() => { if (confirm(`Reset the password for ${m.name}? They are signed out and need the new link.`)) patch(m.id, { resetPassword: true }); }}>Reset password</button>
                <button className="text-btn" onClick={() => patch(m.id, { active: !m.active })}>{m.active ? "Pause" : "Resume"}</button>
                <button className="icon-btn danger-hover" onClick={() => del(m)} aria-label={`Remove ${m.name}`}><Trash2 size={16} /></button></>)}</td>
            </tr>))}</tbody></table></div>
      )}
    </div>
    {isAdmin && (
      <form className="panel" onSubmit={add}>
        <div className="panel-head"><div><h3>Add a person</h3><p>NEXORA emails them an invitation to join and set their own password. If the email already has an account, they are simply added to this workspace.</p></div><UserPlus size={18} className="muted-icon" /></div>
        <div className="add-person-grid">
          <div><label className="field-label slim" htmlFor="tm-name">Name</label><input id="tm-name" className="form-input" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
          <div><label className="field-label slim" htmlFor="tm-email">Email</label><input id="tm-email" type="email" className="form-input" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
          <div><label className="field-label slim" htmlFor="tm-pass">Password <span className="char-count">optional</span></label><input id="tm-pass" type="text" className="form-input" minLength={8} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} placeholder="Leave empty to email an invite" /></div>
          <div><label className="field-label slim" htmlFor="tm-role">Role</label><select id="tm-role" className="form-input" value={form.role} onChange={e => setForm({ ...form, role: e.target.value as Role })}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
        </div>
        <button className="primary-btn" style={{ marginTop: 16 }} disabled={busy}>{busy ? "Adding…" : "Add and send invitation"}</button>
      </form>
    )}
  </>);
}

function AuditTab({ isAdmin }: { isAdmin: boolean }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { if (isAdmin) api<AuditEvent[]>("/api/audit").then(setEvents).catch(e => setError(e instanceof Error ? e.message : "Could not load the audit log.")); }, [isAdmin]);
  if (!isAdmin) return <div className="info-strip"><ShieldCheck size={17} /><span>The audit log is visible to workspace <strong>admins</strong> only.</span></div>;
  return (
    <div className="panel">
      <div className="panel-head"><div><h3>Audit log <span className="count-badge">{events?.length ?? 0}</span></h3><p>Who did what, newest first.</p></div><Activity size={18} className="muted-icon" /></div>
      <InlineError message={error} />
      {!events ? <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p> : events.length ? (
        <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
          <tbody>{events.map(e => <tr key={e.id}><td>{prettyDateTime(e.createdAt)}</td><td>{e.userName || "system"}</td><td><code>{e.action}</code></td><td>{e.target}{e.detail && <div className="cell-sub">{e.detail}</div>}</td></tr>)}</tbody></table></div>
      ) : <Empty text="Nothing recorded yet." />}
    </div>
  );
}

function AiSettingsTab({ ctx, isAdmin }: { ctx: AppContext; isAdmin: boolean }) {
  const [data, setData] = useState<{ model: string; brandVoice: string; blockedTerms: string; dlpMode: string; approvedTemplates: string; routing?: string; models: string[]; defaultModel: string } | null>(null);
  const [blocked, setBlocked] = useState("");
  const [dlp, setDlp] = useState("off");
  const [templates, setTemplates] = useState("");
  const [model, setModel] = useState("");
  const [routing, setRouting] = useState("off");
  const [voice, setVoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ model: string; brandVoice: string; blockedTerms: string; dlpMode: string; approvedTemplates: string; routing?: string; models: string[]; defaultModel: string }>("/api/settings")
      .then(d => { setData(d); setModel(d.model); setVoice(d.brandVoice); setBlocked(d.blockedTerms || ""); setDlp(d.dlpMode || "off"); setTemplates(d.approvedTemplates || ""); setRouting(d.routing === "auto" ? "auto" : "off"); })
      .catch(e => setError(e instanceof Error ? e.message : "Could not load settings."));
  }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await sendJson("/api/settings", { model, brandVoice: voice, blockedTerms: blocked, dlpMode: dlp, approvedTemplates: templates, routing }, "PUT"); ctx.notify("AI settings saved."); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save."); }
    finally { setBusy(false); }
  }
  return (
    <form className="panel" onSubmit={save}>
      <div className="panel-head"><div><h3>AI settings</h3><p>{isAdmin ? "Applies to the assistant, agents, workflows and teams in this workspace." : "Only an admin can change these settings."}</p></div></div>
      <InlineError message={error} onDismiss={() => setError("")} />
      {!data ? <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p> : (
        <div className="settings-grid">
          <div>
            <label className="field-label" htmlFor="ai-model">AI model</label>
            <select id="ai-model" className="form-input" disabled={!isAdmin} value={model} onChange={e => setModel(e.target.value)}>
              <option value="">Default ({data.defaultModel})</option>
              {data.models.filter(m => m !== data.defaultModel).map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <label className="toggle-row">
              <input type="checkbox" disabled={!isAdmin} checked={routing === "auto"} onChange={e => setRouting(e.target.checked ? "auto" : "off")} />
              <span><strong>Smart routing</strong><small>Short, simple questions use the faster backup model; longer or analytical work keeps the model above.</small></span>
            </label>
            <p className="muted-note">If the chosen model is busy, NEXORA retries automatically on a backup. More models can be offered by listing them in the OPENAI_MODELS setting.</p>
          </div>
          <div>
            <label className="field-label" htmlFor="ai-voice">Brand voice and content rules <span className="char-count">{voice.length}/1500</span></label>
            <textarea id="ai-voice" className="form-input" disabled={!isAdmin} maxLength={1500} value={voice} onChange={e => setVoice(e.target.value)}
              placeholder={"e.g. Friendly but professional. Use plain English. Say “team members”, not “resources”. Never promise delivery dates. End emails with “Best regards, the Acme team”."} />
            <p className="muted-note">Every answer, draft and report follows these rules. They change tone and wording only and never override security rules.</p>
          </div>
          <div>
            <label className="field-label" htmlFor="ai-blocked">Blocked terms <span className="char-count">{blocked.length}/2000</span></label>
            <textarea id="ai-blocked" className="form-input" disabled={!isAdmin} maxLength={2000} value={blocked} onChange={e => setBlocked(e.target.value)}
              placeholder={"One word or phrase per line, e.g.\nProject Falcon\ncompetitor name"} />
            <p className="muted-note">These are replaced with [removed] in every AI answer, even if the AI tries to write them.</p>
          </div>
          <div>
            <label className="field-label" htmlFor="ai-templates">Approved templates and wording <span className="char-count">{templates.length}/4000</span></label>
            <textarea id="ai-templates" className="form-input" disabled={!isAdmin} maxLength={4000} value={templates} onChange={e => setTemplates(e.target.value)}
              placeholder={"e.g. Refund reply: “Thank you for contacting us. We have started your refund and it will arrive in 5–7 days.”"} />
            <p className="muted-note">The AI uses these wording blocks when a request matches them, instead of inventing its own.</p>
          </div>
          <div>
            <label className="field-label" htmlFor="ai-dlp">Sensitive data protection</label>
            <select id="ai-dlp" className="form-input" disabled={!isAdmin} value={dlp} onChange={e => setDlp(e.target.value)}>
              <option value="off">Off</option>
              <option value="warn">Warn: allow, but record it in the audit log</option>
              <option value="block">Block: stop messages and uploads that contain it</option>
            </select>
            <p className="muted-note">Checks messages, tasks and uploaded files for card numbers, passwords, private keys, API keys and national ID numbers. Nothing sensitive is stored in the log, only what kind was found.</p>
          </div>
          {isAdmin && <div><button className="primary-btn" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Save settings</button></div>}
        </div>
      )}
    </form>
  );
}

function MemoryTab({ ctx, isAdmin }: { ctx: AppContext; isAdmin: boolean }) {
  const [facts, setFacts] = useState<{ id: string; fact: string; createdBy: string; createdAt: string }[] | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => { try { setFacts(await api("/api/memory")); } catch (e) { setError(e instanceof Error ? e.message : "Could not load company memory."); } }, []);
  useEffect(() => { load(); }, [load]);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try { await sendJson("/api/memory", { fact: text }); setText(""); await load(); ctx.notify("Added to company memory."); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not add."); }
  }
  async function del(id: string) { try { await remove(`/api/memory?id=${encodeURIComponent(id)}`); await load(); } catch (err) { setError(err instanceof Error ? err.message : "Could not remove."); } }
  return (
    <div className="panel">
      <div className="panel-head"><div><h3>Company memory <span className="count-badge">{facts?.length ?? 0}</span></h3><p>Short facts the AI always knows, such as your fiscal year, office hours or preferred terms. Used in the assistant, agents, workflows and teams.</p></div></div>
      <InlineError message={error} onDismiss={() => setError("")} />
      {isAdmin && (
        <form onSubmit={add} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <input className="form-input" aria-label="New fact" maxLength={300} value={text} onChange={e => setText(e.target.value)} placeholder="e.g. Our fiscal year starts on 1 April." />
          <button className="primary-btn" disabled={text.trim().length < 3}>Add fact</button>
        </form>
      )}
      {!facts ? <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p> : !facts.length ? <p className="muted-note">Nothing here yet.{isAdmin ? "" : " Only an admin can add facts."}</p> : (
        <ul className="plain-list">{facts.map(f => (
          <li key={f.id} style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", padding: "6px 0" }}>
            <span>{f.fact} <small className="muted-note">{f.createdBy} · {prettyDateTime(f.createdAt)}</small></span>
            {isAdmin && <button className="icon-btn danger-hover" onClick={() => del(f.id)} aria-label={`Remove: ${f.fact}`}><Trash2 size={16} /></button>}
          </li>))}</ul>
      )}
    </div>
  );
}
