"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell, Bot, BrainCircuit, Check, ClipboardCheck, Headset, KeyRound, LayoutDashboard, Library, LogOut, Map as MapIcon, Menu, MessageSquare, MessageSquarePlus, Moon,
  PanelLeftClose, PanelLeftOpen, Plug, Plus, Search, ShieldCheck, Sun, Users, Workflow, Zap
} from "lucide-react";
import { api, ApiError, prettyDateTime, sendJson } from "@/lib/client/api";
import { can as canDo, ROLE_LABEL, type Permission } from "@/lib/permissions";
import type { Agent, DocumentSummary, NotificationData, SessionInfo, Stats } from "@/lib/types";
import { Modal, ModalHead, Watermark } from "@/components/ui";
import Auth from "@/components/Auth";
import Teams from "@/components/pages/Teams";
import Approvals from "@/components/pages/Approvals";
import Overview from "@/components/pages/Overview";
import Assistant from "@/components/pages/Assistant";
import Knowledge from "@/components/pages/Knowledge";
import Agents, { AgentEditor, type AgentDraft } from "@/components/pages/Agents";
import Workflows from "@/components/pages/Workflows";
import Integrations from "@/components/pages/Integrations";
import Governance from "@/components/pages/Governance";
import Everywhere from "@/components/pages/Everywhere";
import Roadmap from "@/components/pages/Roadmap";
import Feedback from "@/components/pages/Feedback";
import ServiceDesk from "@/components/pages/ServiceDesk";

export type Page = "overview" | "assistant" | "knowledge" | "everywhere" | "agents" | "teams" | "workflows" | "approvals" | "integrations" | "governance" | "roadmap" | "feedback" | "tickets";

const NAV: { id: Page; label: string; icon: typeof LayoutDashboard; group: string }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, group: "Workspace" },
  { id: "assistant", label: "AI assistant", icon: MessageSquare, group: "Workspace" },
  { id: "knowledge", label: "Knowledge hub", icon: Library, group: "Workspace" },
  { id: "everywhere", label: "Search everywhere", icon: Search, group: "Workspace" },
  { id: "agents", label: "Agent studio", icon: Bot, group: "Build" },
  { id: "teams", label: "Agent teams", icon: Users, group: "Build" },
  { id: "workflows", label: "Workflow lab", icon: Workflow, group: "Build" },
  { id: "approvals", label: "Approvals", icon: ClipboardCheck, group: "Manage" },
  { id: "integrations", label: "Integrations", icon: Plug, group: "Manage" },
  { id: "governance", label: "Governance", icon: ShieldCheck, group: "Manage" },
  { id: "tickets", label: "Service desk", icon: Headset, group: "Manage" },
  { id: "feedback", label: "Feedback (Internal)", icon: MessageSquarePlus, group: "Manage" },
  { id: "roadmap", label: "Roadmap", icon: MapIcon, group: "Manage" }
];
const PAGES = NAV.map(n => n.id);

const EMPTY_STATS: Stats = {
  workspace: "Workspace", documents: 0, chunks: 0, agents: 0, agentRuns: 0, workflows: 0, conversations: 0,
  teamRuns: 0, connections: 0, pendingApprovals: 0, search: { model: "", kind: "local", passages: 0, embedded: 0 },
  latestDocs: [], latestRuns: [], ai: { configured: true, model: "", provider: "" }
};

export type AppContext = {
  go: (page: Page) => void;
  notify: (message: string) => void;
  refresh: () => Promise<void>;
  docs: DocumentSummary[];
  agents: Agent[];
  stats: Stats;
  loaded: boolean;
  openAgentEditor: (draft?: AgentDraft) => void;
  openSetupHelp: () => void;
  session: SessionInfo;
  role: "viewer" | "editor" | "admin";
  can: (permission: Permission) => boolean;
};

/** Top level: shows sign-in / first-time setup until there is a valid session, then the workspace. */
export default function App() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setSession(await api<SessionInfo>("/api/auth/me")); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not reach NEXORA."); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <main className="app-shell light auth-shell"><div className="auth-card"><h1>Can&apos;t reach NEXORA</h1><p>{error}</p><button className="primary-btn auth-submit" onClick={load}>Try again</button></div><Watermark /></main>;
  if (!session) return <main className="app-shell light auth-shell"><p className="muted-note">Loading…</p><Watermark /></main>;
  if (!session.user) return <Auth needsSetup={session.needsSetup} setupCodeRequired={!!(session as { setupCodeRequired?: boolean }).setupCodeRequired} signupOpen={!!session.signupOpen} googleEnabled={!!session.googleEnabled} onDone={load} />;
  return <Shell key={session.workspace?.id} session={session} reloadSession={load} />;
}

function Shell({ session, reloadSession }: { session: SessionInfo; reloadSession: () => Promise<void> }) {
  const role = session.role || "viewer";
  const [page, setPage] = useState<Page>("overview");
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [setupHelp, setSetupHelp] = useState(false);
  const [wsModal, setWsModal] = useState(false);
  const [wsName, setWsName] = useState("");
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const [agentDraft, setAgentDraft] = useState<AgentDraft | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState<NotificationData>({ items: [], unread: 0 });
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const loadNotes = useCallback(async () => { try { setNotes(await api<NotificationData>("/api/notifications")); } catch { /* the bell just keeps its last state */ } }, []);
  useEffect(() => { loadNotes(); const t = setInterval(loadNotes, 30000); return () => clearInterval(t); }, [loadNotes]);
  useEffect(() => {
    if (!bellOpen) return;
    const close = (e: MouseEvent) => { if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false); };
    document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close);
  }, [bellOpen]);
  const readNotes = async (ids?: string[]) => { try { await sendJson("/api/notifications", ids ? { ids } : {}); } catch { /* ignore */ } await loadNotes(); };
  const mainRef = useRef<HTMLDivElement>(null);

  // Navigation uses the URL hash (#knowledge, #agents …) so refresh and the browser Back button work.
  useEffect(() => {
    const sync = () => {
      const target = window.location.hash.replace("#", "") as Page;
      setPage(PAGES.includes(target) ? target : "overview");
      setMobileNav(false);
      window.scrollTo({ top: 0 });
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const go = useCallback((p: Page) => {
    if (window.location.hash === `#${p}`) return;
    window.location.hash = p;
  }, []);

  // Theme: light "paper" look by default; the choice is remembered.
  useEffect(() => {
    try {
      const saved = localStorage.getItem("nexora-theme");
      if (saved === "light" || saved === "dark") setTheme(saved);
    } catch { /* storage unavailable */ }
  }, []);
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("nexora-theme", next); } catch { /* storage unavailable */ }
  }

  const refresh = useCallback(async () => {
    try {
      const [d, a, s] = await Promise.all([
        api<DocumentSummary[]>("/api/documents"), api<Agent[]>("/api/agents"), api<Stats>("/api/stats")
      ]);
      setDocs(d); setAgents(a); setStats(s); setLoadError("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { reloadSession(); return; }
      setLoadError(e instanceof Error ? e.message : "Could not load workspace data.");
    } finally {
      setLoaded(true);
    }
  }, [reloadSession]);
  useEffect(() => { refresh(); }, [refresh]);
  // Keep the pending-approvals badge fresh while the app is open.
  useEffect(() => { const t = window.setInterval(() => { api<Stats>("/api/stats").then(setStats).catch(() => {}); }, 20000); return () => window.clearInterval(t); }, []);

  const toastTimer = useRef<number | undefined>(undefined);
  const notify = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [menuOpen]);

  const ctx: AppContext = {
    go, notify, refresh, docs, agents, stats, loaded,
    openAgentEditor: draft => setAgentDraft(draft || { name: "", description: "", instructions: "", useKnowledge: true }),
    openSetupHelp: () => setSetupHelp(true),
    session, role, can: (p: Permission) => canDo(role, p)
  };
  async function signOut() { try { await sendJson("/api/auth/logout", {}); } finally { await reloadSession(); } }
  async function switchWorkspace(id: string) { await sendJson("/api/auth/switch", { workspaceId: id }); await reloadSession(); }
  async function createWorkspace() {
    if (!wsName.trim()) return;
    try { const w = await sendJson<{ id: string }>("/api/workspaces", { name: wsName.trim() }); setWsModal(false); setWsName(""); await switchWorkspace(w.id); }
    catch (e) { notify(e instanceof Error ? e.message : "Could not create the workspace."); }
  }
  const initial = (session.user?.name || "N").charAt(0).toUpperCase();
  const pageTitle = NAV.find(n => n.id === page)?.label || "Overview";
  const ai = stats.ai;

  return (
    <main className={`app-shell ${theme}`}>
      <Decor />
      <Watermark />
      <aside className={`sidebar ${collapsed ? "collapsed" : ""} ${mobileNav ? "mobile-open" : ""}`} aria-label="Main navigation">
        <div className="brand-row">
          <a className="brand-link" href="/#overview" aria-label="NEXORA AI home">
            <div className="brand-mark"><BrainCircuit size={21} /></div>
            {!collapsed && <div className="brand-name">NEXORA<span>AI</span><small>your company brain</small></div>}
          </a>
          <button className="icon-btn collapse-btn" onClick={() => setCollapsed(v => !v)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>
        {!collapsed && (
          <div className="workspace-switch">
            <div className="workspace-avatar">{(session.workspace?.name || stats.workspace).charAt(0).toUpperCase()}</div>
            <span>
              {(session.workspaces?.length || 0) > 1
                ? <select aria-label="Switch workspace" className="ws-select" value={session.workspace?.id} onChange={e => switchWorkspace(e.target.value)}>
                    {session.workspaces!.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                : session.workspace?.name}
              <small className="ws-sub">Your role: {ROLE_LABEL[role]}</small>
            </span>
            {canDo(role, "manage") && <button className="icon-btn ws-add" onClick={() => setWsModal(true)} aria-label="Create a new workspace" title="Create a new, separate workspace"><Plus size={15} /></button>}
          </div>
        )}
        <nav className="nav-groups">
          {["Workspace", "Build", "Manage"].map(group => (
            <div className="nav-group" key={group}>
              {!collapsed && <div className="nav-label">{group}</div>}
              {NAV.filter(item => item.group === group).map(item => {
                const Icon = item.icon;
                return (
                  <a key={item.id} href={`#${item.id}`} className={`nav-item ${page === item.id ? "active" : ""}`}
                     aria-current={page === item.id ? "page" : undefined} title={collapsed ? item.label : undefined}
                     onClick={() => setMobileNav(false)}>
                    <Icon size={18} />{!collapsed && <span>{item.label}</span>}
                    {!collapsed && item.id === "agents" && <span className="nav-count">{agents.length}</span>}
                    {!collapsed && item.id === "knowledge" && <span className="nav-count">{docs.length}</span>}
                    {!collapsed && item.id === "approvals" && stats.pendingApprovals > 0 && <span className="nav-count hot">{stats.pendingApprovals}</span>}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
        {!collapsed && (
          <div className="sidebar-bottom">
            <div className="plan-card">
              <div className="plan-icon"><Zap size={16} /></div>
              <strong>NEXORA AI v1.0</strong>
              <p>Chat, agents with attachments, workflows with a visual canvas and daily schedules, roles and approvals. Connectors use sample data; see the roadmap for what is real vs. next.</p>
              <div className="plan-meter"><i /></div>
              <a className="text-btn" href="#roadmap">View roadmap</a>
            </div>
            <div className="profile-row"><div className="profile-avatar">{initial}</div><div><strong>{session.user?.name}</strong><small>{ROLE_LABEL[role]} · {session.user?.email}</small></div></div>
          </div>
        )}
      </aside>

      {mobileNav && <div className="mobile-scrim" onClick={() => setMobileNav(false)} />}
      <section className="main-area" ref={mainRef}>
        <header className="topbar">
          <div className="top-left">
            <button className="icon-btn mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open menu"><Menu size={19} /></button>
            <div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{pageTitle}</strong></div>
          </div>
          <div className="top-actions">
            <button className={`status-pill ${ai.configured ? "" : "warn"}`} onClick={() => setSetupHelp(true)}
                    title={ai.configured ? `Connected to ${ai.provider} · ${ai.model}` : "AI key missing — click for setup help"}>
              <span /> {!loaded ? "Checking…" : ai.configured ? `AI connected · ${ai.model}` : "AI key missing"}
            </button>
            <button className="icon-btn" onClick={toggleTheme} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <div className="menu-wrap" ref={bellRef}>
              <button className="icon-btn bell-btn" onClick={() => { setBellOpen(v => !v); loadNotes(); }} aria-haspopup="true" aria-expanded={bellOpen} aria-label={`Notifications${notes.unread ? `, ${notes.unread} unread` : ""}`}>
                <Bell size={18} />{notes.unread > 0 && <span className="bell-badge">{notes.unread > 9 ? "9+" : notes.unread}</span>}
              </button>
              {bellOpen && (
                <div className="dropdown notif-panel" role="region" aria-label="Notifications">
                  <div className="dropdown-head notif-head"><strong>Notifications</strong>{notes.unread > 0 && <button className="text-btn" onClick={() => readNotes()}>Mark all as read</button>}</div>
                  {notes.items.length === 0 && <p className="muted-note notif-empty">Nothing yet. You will see it here when someone tags you.</p>}
                  {notes.items.map(n => (
                    <button key={n.id} className={`notif-item ${n.readAt ? "" : "unread"}`} onClick={() => { setBellOpen(false); if (!n.readAt) readNotes([n.id]); if (PAGES.includes(n.link as Page)) go(n.link as Page); }}>
                      <span><strong>{n.title}</strong>{n.body && <small>{n.body.length > 90 ? `${n.body.slice(0, 90)}…` : n.body}</small>}<small>{prettyDateTime(n.createdAt)}</small></span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="menu-wrap" ref={menuRef}>
              <button className="top-avatar" onClick={() => setMenuOpen(v => !v)} aria-haspopup="menu" aria-expanded={menuOpen} aria-label="Account menu">{initial}</button>
              {menuOpen && (
                <div className="dropdown" role="menu">
                  <div className="dropdown-head"><strong>{session.user?.name}</strong><small>{ROLE_LABEL[role]} · {session.workspace?.name}</small></div>
                  <button role="menuitem" onClick={() => { setSetupHelp(true); setMenuOpen(false); }}><KeyRound size={15} /> AI connection</button>
                  <button role="menuitem" onClick={() => { toggleTheme(); setMenuOpen(false); }}>{theme === "dark" ? <Sun size={15} /> : <Moon size={15} />} {theme === "dark" ? "Light mode" : "Dark mode"}</button>
                  <button role="menuitem" onClick={() => { go("governance"); setMenuOpen(false); }}><ShieldCheck size={15} /> Security & governance</button>
                  <button role="menuitem" onClick={() => { go("roadmap"); setMenuOpen(false); }}><MapIcon size={15} /> Product roadmap</button>
                  <button role="menuitem" onClick={() => { setMenuOpen(false); signOut(); }}><LogOut size={15} /> Sign out</button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className={`page-content ${page === "assistant" ? "wide" : ""}`}>
          {loadError && <div className="alert" role="alert"><span>{loadError}</span><button onClick={refresh}>Retry</button></div>}
          {loaded && !ai.configured && page !== "governance" && page !== "roadmap" && (
            <div className="warning-strip setup-strip">
              <KeyRound size={17} />
              <span><strong>AI is not connected yet.</strong> The knowledge hub works, but the assistant, agents and workflows need your OpenAI API key.</span>
              <button className="secondary-btn" onClick={() => setSetupHelp(true)}>How to connect</button>
            </div>
          )}
          {page === "overview" && <Overview ctx={ctx} />}
          <div hidden={page !== "assistant"}><Assistant ctx={ctx} active={page === "assistant"} /></div>
          {page === "knowledge" && <Knowledge ctx={ctx} />}
          {page === "everywhere" && <Everywhere />}
          {page === "agents" && <Agents ctx={ctx} />}
          {page === "teams" && <Teams ctx={ctx} />}
          {page === "approvals" && <Approvals ctx={ctx} />}
          <div hidden={page !== "workflows"}><Workflows ctx={ctx} active={page === "workflows"} /></div>
          {page === "integrations" && <Integrations ctx={ctx} />}
          {page === "governance" && <Governance ctx={ctx} />}
          {page === "feedback" && <Feedback ctx={ctx} />}
          {page === "tickets" && <ServiceDesk ctx={ctx} />}
          {page === "roadmap" && <Roadmap />}
        </div>
      </section>

      {wsModal && (
        <Modal onClose={() => setWsModal(false)} label="Create a workspace">
          <ModalHead eyebrow="New workspace" icon={<Plus size={13} />} title="Create a separate workspace" subtitle="It starts empty: its own documents, agents and history. People in other workspaces cannot see it." onClose={() => setWsModal(false)} />
          <label className="field-label" htmlFor="ws-name">Workspace name</label>
          <input id="ws-name" className="form-input" value={wsName} maxLength={60} onChange={e => setWsName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") createWorkspace(); }} placeholder="e.g. Finance team" />
          <div className="modal-actions"><button className="secondary-btn" onClick={() => setWsModal(false)}>Cancel</button><button className="primary-btn" disabled={wsName.trim().length < 2} onClick={createWorkspace}>Create workspace</button></div>
        </Modal>
      )}
      {agentDraft && <AgentEditor draft={agentDraft} ctx={ctx} onClose={() => setAgentDraft(null)} />}
      {setupHelp && <SetupHelp configured={ai.configured} model={ai.model} provider={ai.provider} onClose={() => setSetupHelp(false)} />}
      {toast && <div className="toast" role="status"><Check size={16} />{toast}</div>}
    </main>
  );
}

function SetupHelp({ configured, model, provider, onClose }: { configured: boolean; model: string; provider: string; onClose: () => void }) {
  return (
    <Modal onClose={onClose} label="AI connection">
      <ModalHead eyebrow="AI connection" icon={<KeyRound size={13} />} title={configured ? "AI is connected" : "Connect your AI key"} onClose={onClose} />
      {configured ? (
        <p className="modal-copy">NEXORA is using <strong>{provider}</strong> with the model <strong>{model}</strong>. Your API key stays on the server (in the <code>.env.local</code> file) and is never sent to the browser.</p>
      ) : (
        <ol className="steps-list">
          <li>Get an API key from <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">platform.openai.com/api-keys</a> (it starts with <code>sk-</code>).</li>
          <li>In the <strong>nexora-ai</strong> folder, open the file <code>.env.local</code> with TextEdit.</li>
          <li>Paste your key after <code>OPENAI_API_KEY=</code> and save the file.</li>
          <li>In Terminal, press <kbd>Control</kbd> + <kbd>C</kbd> to stop NEXORA, then run <code>npm run dev</code> again.</li>
        </ol>
      )}
      <div className="modal-hint"><ShieldCheck size={14} /> Never paste your key into the chat box or a document — only into <code>.env.local</code>.</div>
      <div className="modal-actions"><button className="primary-btn" onClick={onClose}>Got it</button></div>
    </Modal>
  );
}

/** Background décor: soft pipes and confetti dashes, drawn as original SVG. Purely decorative. */
function Decor() {
  return (
    <div className="decor" aria-hidden="true">
      <svg style={{ right: -120, top: 120 }} width="520" height="520" viewBox="0 0 520 520" fill="none">
        <path className="pipe" d="M500 40C300 40 200 120 200 260s110 220 300 220" strokeWidth="46" strokeLinecap="round" />
      </svg>
      <svg style={{ left: 180, bottom: -160 }} width="560" height="380" viewBox="0 0 560 380" fill="none">
        <path className="pipe2" d="M30 360c40-180 180-300 500-300" strokeWidth="34" strokeLinecap="round" />
      </svg>
      <svg style={{ left: 300, top: 0 }} width="1200" height="900" viewBox="0 0 1200 900" fill="none">
        <path className="dash" d="M40 60l22-38M1100 160l30 26M980 820l18-40M520 40l40 6M1160 520l-10 44" strokeWidth="9" strokeLinecap="round" />
      </svg>
    </div>
  );
}
