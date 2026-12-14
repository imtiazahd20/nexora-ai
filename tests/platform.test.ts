import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** End-to-end tests against a throwaway SQLite database: isolation, permissions, connectors, approvals. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-test-"));
process.env.NEXORA_DB_PATH = path.join(dir, "test.sqlite");
if (process.env.NEXORA_TEST_DB === "pglite") process.env.NEXORA_DB_DRIVER = "pglite"; // run the same tests on Postgres: NEXORA_TEST_DB=pglite npm test
process.env.NEXORA_UPLOAD_DIR = path.join(dir, "uploads");
process.env.OPENAI_API_KEY = "";
process.env.OPENAI_FALLBACK_MODEL = "lite-x";
process.env.NEXORA_EMBEDDINGS = "local";

type Mods = {
  db: typeof import("@/lib/server/db")["default"];
  retrieval: typeof import("@/lib/server/retrieval");
  connectors: typeof import("@/lib/server/connectors/service");
  workflows: typeof import("@/lib/server/workflows");
  approvals: typeof import("@/lib/server/approvals");
  store: typeof import("@/lib/server/approvals-store");
  orch: typeof import("@/lib/server/orchestrator");
  chunking: typeof import("@/lib/server/retrieval/chunking");
};
let m: Mods;
const admin = { userId: "u-admin", userName: "Ada Admin", email: "ada@x.test", workspaceId: "ws-a", role: "admin" as const };
const viewer = { ...admin, userId: "u-vic", userName: "Vic Viewer", role: "viewer" as const };
const other = { ...admin, workspaceId: "ws-b", userId: "u-b", userName: "Bea" };

async function addDoc(ws: string, id: string, name: string, text: string, access: string) {
  (await m.db.prepare("INSERT INTO documents (id, workspace_id, name, mime_type, size, content, source, access, created_at) VALUES (?, ?, ?, 'text/plain', ?, ?, 'upload', ?, ?)")
    .run(id, ws, name, text.length, text, access, new Date().toISOString()));
  const parts = m.chunking.chunkText(text);
  for (let i = 0; i < parts.length; i++) await m.db.prepare("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)").run(`${id}:${i}`, id, ws, i, parts[i]);
}

beforeAll(async () => {
  m = {
    db: (await import("@/lib/server/db")).default,
    retrieval: await import("@/lib/server/retrieval"),
    connectors: await import("@/lib/server/connectors/service"),
    workflows: await import("@/lib/server/workflows"),
    approvals: await import("@/lib/server/approvals"),
    store: await import("@/lib/server/approvals-store"),
    orch: await import("@/lib/server/orchestrator"),
    chunking: await import("@/lib/server/retrieval/chunking")
  };
  for (const [id, name] of [["ws-a", "A"], ["ws-b", "B"]]) await m.db.prepare("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)").run(id, name, new Date().toISOString());
  for (const u of [admin, viewer, other]) await m.db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, 'x', ?) ON CONFLICT DO NOTHING").run(u.userId, `${u.userId}@x.test`, u.userName, new Date().toISOString());
  await addDoc("ws-a", "d1", "travel.txt", "The hotel limit is 180 USD per night for business travel.", "viewer");
  await addDoc("ws-a", "d2", "salaries.txt", "Confidential salary bands: the hotel manager earns 90000 per year.", "admin");
  await addDoc("ws-b", "d3", "other-company.txt", "The hotel limit at the other company is 999 USD per night.", "viewer");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("workspace isolation and permission-aware search", () => {
  it("never returns another workspace's documents", async () => {
    const hits = await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "admin", query: "hotel limit per night" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every(h => h.documentId !== "d3")).toBe(true);
    const b = await m.retrieval.retriever.search({ workspaceId: "ws-b", role: "admin", query: "hotel limit per night" });
    expect(b.map(h => h.documentId)).toEqual(["d3"]);
  });
  it("hides admin-only documents from viewers but not from admins", async () => {
    const v = await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "viewer", query: "salary hotel manager earns" });
    expect(v.some(h => h.documentId === "d2")).toBe(false);
    const a = await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "admin", query: "salary hotel manager earns" });
    expect(a.some(h => h.documentId === "d2")).toBe(true);
  });
  it("finds the right passage by meaning when no words overlap", async () => {
    await addDoc("ws-a", "d4", "lodging.txt", "Accommodation spending is capped each evening at a fixed amount.", "viewer");
    const hits = await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "viewer", query: "hotel budget" });
    expect(hits.some(h => h.documentId === "d4")).toBe(true);
    expect(hits.find(h => h.documentId === "d4")?.via).toBe("meaning");
  });
});

describe("connectors (sandbox)", () => {
  it("requires a connection before syncing", async () => {
    await expect(m.connectors.sync(admin, "jira")).rejects.toThrow(/Connect this tool first/);
  });
  it("syncs sample data with access levels, and a second sync changes nothing", async () => {
    await m.connectors.connect(admin, "sap");
    const first = await m.connectors.sync(admin, "sap");
    expect(first.added).toBe(3);
    const again = await m.connectors.sync(admin, "sap");
    expect(again).toMatchObject({ added: 0, updated: 0, removed: 0 });
    const budget = (await m.db.prepare("SELECT access FROM documents WHERE workspace_id = 'ws-a' AND source = 'sap' LIMIT 1").get()) as { access: string };
    expect(budget.access).toBe("admin");
    const asViewer = await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "viewer", query: "FY2026 budget unallocated IT" });
    expect(asViewer.some(h => /SAP/.test(h.documentName))).toBe(false);
    const asAdmin = await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "admin", query: "FY2026 budget unallocated IT" });
    expect(asAdmin.some(h => /SAP/.test(h.documentName))).toBe(true);
  });
  it("keeps connections per workspace and removes knowledge on disconnect", async () => {
    await expect(m.connectors.sync(other, "sap")).rejects.toThrow();
    expect(await m.connectors.disconnect(admin, "sap")).toBe(3);
    expect((await m.db.prepare("SELECT COUNT(*) as c FROM documents WHERE source = 'sap'").get())).toEqual({ c: 0 });
  });
  it("rejects actions with missing fields", async () => {
    await m.connectors.connect(admin, "jira");
    await expect(m.connectors.executeAction(admin, { connectorId: "jira", actionId: "create_issue", params: { project: "NEX" } })).rejects.toThrow(/Fill in/);
  });
});

describe("approvals and workflows", () => {
  const steps = [
    { type: "retrieve" as const },
    { type: "approval" as const, name: "Check it", message: "Review {{input}}" },
    { type: "action" as const, connector: "slack", action: "post_message", params: { channel: "#x", message: "Update: {{input}}" } }
  ];
  async function automation(id: string) {
    await m.db.prepare("INSERT INTO automations (id, workspace_id, name, description, steps, created_at, updated_at) VALUES (?, 'ws-a', 'Test flow', '', ?, ?, ?)")
      .run(id, JSON.stringify(steps), new Date().toISOString(), new Date().toISOString());
  }

  it("refuses to start when a needed tool is not connected", async () => {
    await automation("auto-1");
    await expect(m.workflows.runWorkflow(admin, "auto-1", "hotel")).rejects.toThrow(/Connect it first/);
  });

  it("pauses at approval, resumes on approve, and runs the action only after approval", async () => {
    await m.connectors.connect(admin, "slack");
    const run = await m.workflows.runWorkflow(admin, "auto-1", "hotel limits");
    expect(run.status).toBe("waiting_approval");
    expect(run.steps.map(s => s.status)).toEqual(["completed", "waiting", "pending"]);
    expect((await m.db.prepare("SELECT COUNT(*) as c FROM connector_actions WHERE connector_id = 'slack'").get())).toEqual({ c: 0 });

    const first = (await m.store.listApprovals("ws-a")).find(a => a.sourceId === run.id && a.status === "pending")!;
    expect(first.kind).toBe("workflow_step");
    const r1 = await m.approvals.decide(admin, first.id, "approve", "ok");
    expect(r1.resumed).toBe("waiting_approval");
    expect((await m.db.prepare("SELECT COUNT(*) as c FROM connector_actions WHERE connector_id = 'slack'").get())).toEqual({ c: 0 });

    const second = (await m.store.listApprovals("ws-a")).find(a => a.sourceId === run.id && a.status === "pending")!;
    expect(second.kind).toBe("connector_action");
    expect((second.payload as { params: Record<string, string> }).params.message).toBe("Update: hotel limits");
    const r2 = await m.approvals.decide(admin, second.id, "approve", "");
    expect(r2.resumed).toBe("completed");
    const logged = (await m.db.prepare("SELECT mode FROM connector_actions WHERE connector_id = 'slack'").all()) as { mode: string }[];
    expect(logged).toEqual([{ mode: "sandbox" }]);
    const row = (await m.db.prepare("SELECT status FROM workflow_runs WHERE id = ?").get(run.id)) as { status: string };
    expect(row.status).toBe("completed");
  });

  it("stops the run and runs nothing when an approval is rejected", async () => {
    const before = ((await m.db.prepare("SELECT COUNT(*) as c FROM connector_actions").get()) as { c: number }).c;
    const run = await m.workflows.runWorkflow(admin, "auto-1", "second try");
    const a = (await m.store.listApprovals("ws-a")).find(x => x.sourceId === run.id && x.status === "pending")!;
    const r = await m.approvals.decide(admin, a.id, "reject", "not now");
    expect(r.resumed).toBe("rejected");
    const row = (await m.db.prepare("SELECT status, steps FROM workflow_runs WHERE id = ?").get(run.id)) as { status: string; steps: string };
    expect(row.status).toBe("rejected");
    expect((JSON.parse(row.steps) as { status: string }[]).map(s => s.status)).toEqual(["completed", "failed", "skipped"]);
    expect(((await m.db.prepare("SELECT COUNT(*) as c FROM connector_actions").get()) as { c: number }).c).toBe(before);
  });

  it("cannot decide an approval twice or from another workspace", async () => {
    const run = await m.workflows.runWorkflow(admin, "auto-1", "third");
    const a = (await m.store.listApprovals("ws-a")).find(x => x.sourceId === run.id && x.status === "pending")!;
    await expect(m.approvals.decide(other, a.id, "approve", "")).rejects.toThrow(/not found/i);
    await m.approvals.decide(admin, a.id, "reject", "");
    await expect(m.approvals.decide(admin, a.id, "approve", "")).rejects.toThrow(/already decided/);
  });

  it("includes built-in templates plus workspace automations, scoped per workspace", async () => {
    const a = (await m.workflows.listTemplates("ws-a")).map(t => t.key);
    const b = (await m.workflows.listTemplates("ws-b")).map(t => t.key);
    expect(a).toContain("risk-to-jira"); expect(a).toContain("auto-1");
    expect(b).not.toContain("auto-1");
  });
  it("fills in {{input}} and {{last}}", () => {
    expect(m.workflows.render("Risk: {{input}} / {{ last }}", { input: "X", last: "Y" })).toBe("Risk: X / Y");
  });
});

describe("team planning helpers", () => {
  const agents = [{ name: "Research Analyst" }, { name: "Risk Reviewer" }, { name: "Executive Writer" }];
  it("reads a valid plan and fixes agent name casing", () => {
    const plan = m.orch.parsePlan('Sure! {"steps":[{"agent":"research analyst","task":"Find facts"},{"agent":"Executive Writer","task":"Write"}]}', agents, "goal");
    expect(plan).toEqual([{ agent: "Research Analyst", task: "Find facts" }, { agent: "Executive Writer", task: "Write" }]);
  });
  it("drops unknown agents and falls back when the plan is unusable", () => {
    const plan = m.orch.parsePlan('{"steps":[{"agent":"Ghost","task":"x"}]}', agents, "my goal");
    expect(plan[0]).toEqual({ agent: "Research Analyst", task: "my goal" });
    expect(plan.at(-1)?.agent).toBe("Executive Writer");
    expect(m.orch.parsePlan("not json at all", agents, "g").length).toBe(2);
  });
  it("limits a plan to four steps", () => {
    const many = JSON.stringify({ steps: Array.from({ length: 9 }, () => ({ agent: "Risk Reviewer", task: "t" })) });
    expect(m.orch.parsePlan(many, agents, "g").length).toBe(4);
  });
  it("extracts proposed actions and strips them from the answer", () => {
    const { clean, proposals } = m.orch.parseProposals('Final answer.\n```actions\n[{"connector":"jira","action":"create_issue","params":{"project":"NEX","summary":"S","description":"D"}}]\n```');
    expect(clean).toBe("Final answer.");
    expect(proposals).toHaveLength(1);
    expect(proposals[0].params.summary).toBe("S");
    expect(m.orch.parseProposals("no block").proposals).toEqual([]);
    expect(m.orch.parseProposals("```actions\n{bad json```").proposals).toEqual([]);
  });
});

describe("invitations", () => {
  it("lets a person set their password once from an invite link", async () => {
    const inv = await import("@/lib/server/invites");
    const { verifyPassword } = await import("@/lib/server/password");
    await m.db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u-inv', 'new@x.test', 'Newbie', 'scrypt$00$00', ?)").run(new Date().toISOString());
    const token = await inv.createInvite("u-inv", "ws-a");
    expect(await inv.acceptInvite("wrong-token-wrong-token-wrong", "password123")).toBeNull();
    const joined = await inv.acceptInvite(token, "password123");
    expect(joined?.email).toBe("new@x.test");
    const row = (await m.db.prepare("SELECT password_hash as h FROM users WHERE id = 'u-inv'").get()) as { h: string };
    expect(verifyPassword("password123", row.h)).toBe(true);
    expect(await inv.acceptInvite(token, "another-pass1")).toBeNull();
  });
});

describe("document folders", () => {
  it("stores a folder per document and the column exists after migration", async () => {
    await addDoc("ws-a", "d-folder", "hr.txt", "Remote work policy text for folders.", "viewer");
    await m.db.prepare("UPDATE documents SET folder = ? WHERE id = ?").run("HR policies", "d-folder");
    const row = (await m.db.prepare("SELECT folder FROM documents WHERE id = 'd-folder'").get()) as { folder: string };
    expect(row.folder).toBe("HR policies");
    const other = (await m.db.prepare("SELECT folder FROM documents WHERE workspace_id = 'ws-a' AND id != 'd-folder' LIMIT 1").get()) as { folder: string } | undefined;
    if (other) expect(other.folder).toBe("");
  });
});

describe("batch 1 features", () => {
  it("stores workspace AI settings and only accepts allowed models", async () => {
    const { getSettings, saveSettings } = await import("@/lib/server/settings");
    await saveSettings("ws-a", { brandVoice: "Be friendly.", model: "not-a-real-model", blockedTerms: "", dlpMode: "off", approvedTemplates: "" });
    expect((await getSettings("ws-a")).model).toBe(""); // unknown model is ignored
    expect((await getSettings("ws-a")).brandVoice).toBe("Be friendly.");
    expect((await getSettings("ws-b")).brandVoice).toBe(""); // other workspace unaffected
  });
  it("adds the brand voice to prompts without dropping the security rules", async () => {
    const { buildMessages } = await import("@/lib/server/ai");
    const msgs = buildMessages({ system: "You are X.", prompt: "Hi", context: [], brandVoice: "Say team members, never resources." });
    const system = String(msgs[0].content);
    expect(system).toContain("Say team members, never resources.");
    expect(system).toContain("SECURITY:");
  });
  it("has department packs with unique agent names", async () => {
    const { AGENT_PACKS } = await import("@/lib/server/seed");
    const names = AGENT_PACKS.flatMap(p => p.agents.map(a => a.name));
    expect(AGENT_PACKS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(names).size).toBe(names.length);
  });
  it("logs searches per workspace", async () => {
    const { retriever } = await import("@/lib/server/retrieval");
    await retriever.search({ workspaceId: "ws-a", role: "admin", query: "zebra quantum pineapple policy" });
    await new Promise(r => setTimeout(r, 200));
    const row = (await m.db.prepare("SELECT results FROM search_log WHERE workspace_id = 'ws-a' AND query = ?").get("zebra quantum pineapple policy")) as { results: number } | undefined;
    expect(row).toBeTruthy();
    const other = await m.db.prepare("SELECT 1 FROM search_log WHERE workspace_id = 'ws-b' AND query = ?").get("zebra quantum pineapple policy");
    expect(other).toBeFalsy();
  });
});

describe("product feedback and notifications", () => {
  it("notifies tagged people (not the author), keeps workspaces apart and lets only the owner read their bell", async () => {
    const fb = await import("@/lib/server/feedback");
    const now = new Date().toISOString();
    for (const [id, name] of [["u-sara", "Sara Rahman"], ["u-sar", "Sar"]]) {
      await m.db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, 'x', ?)").run(id, `${id}@x.test`, name, now);
      await m.db.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, 'ws-a', 'editor')").run(id);
    }
    const people = await fb.listPeople("ws-a");
    expect(fb.findMentions("hi @Sara Rahman, and @Sar!", people).map(p => p.id).sort()).toEqual(["u-sar", "u-sara"]);
    expect(fb.findMentions("email me@Sara Rahman.com", people)).toHaveLength(0);
    const { id, mentions } = await fb.createFeedback({ workspaceId: "ws-a", userId: "u-admin", userName: "Ada Admin", category: "idea", body: "Please check this @Sara Rahman and @Ada Admin" });
    expect(mentions.map(p => p.id)).toContain("u-sara");
    const sara = await fb.listNotifications("ws-a", "u-sara");
    expect(sara.unread).toBe(1);
    expect((await fb.listNotifications("ws-a", "u-admin")).unread).toBe(0); // no self-notification
    expect((await fb.listNotifications("ws-b", "u-sara")).unread).toBe(0);
    await fb.markRead("ws-a", "u-admin", [sara.items[0] ? (sara.items[0] as unknown as { id: string }).id : ""]);
    expect((await fb.listNotifications("ws-a", "u-sara")).unread).toBe(1); // someone else cannot clear it
    await fb.markRead("ws-a", "u-sara");
    expect((await fb.listNotifications("ws-a", "u-sara")).unread).toBe(0);
    expect(await fb.toggleLike("ws-a", id, "u-sara")).toBe(true);
    expect((await fb.listFeedback("ws-a", "u-sara"))[0].liked).toBe(true);
    expect(await fb.toggleLike("ws-b", id, "u-b")).toBe(false);
    expect(await fb.setStatus("ws-a", id, "planned")).toBe(true);
    expect((await fb.listNotifications("ws-a", "u-admin")).unread).toBe(1); // author told about status
    expect(await fb.listFeedback("ws-b", "u-b")).toHaveLength(0);
  });
});

describe("feedback reply threads", () => {
  it("adds replies to a thread, notifies the starter and tagged people, and stays inside the workspace", async () => {
    const fb = await import("@/lib/server/feedback");
    const { id } = await fb.createFeedback({ workspaceId: "ws-a", userId: "u-sara", userName: "Sara Rahman", category: "bug", body: "Thread starter without tags" });
    const before = (await fb.listNotifications("ws-a", "u-sara")).unread;
    const r = await fb.createReply({ workspaceId: "ws-a", userId: "u-admin", userName: "Ada Admin", feedbackId: id, body: "On it, @Sar can you help?" });
    expect(r?.mentions.map(p => p.id)).toEqual(["u-sar"]);
    expect((await fb.listNotifications("ws-a", "u-sara")).unread).toBe(before + 1); // thread starter told
    expect((await fb.listNotifications("ws-a", "u-sar")).unread).toBeGreaterThan(0); // tagged person told
    await fb.createReply({ workspaceId: "ws-a", userId: "u-sara", userName: "Sara Rahman", feedbackId: id, body: "Thanks!" });
    const thread = (await fb.listFeedback("ws-a", "u-admin")).find(f => (f as unknown as { id: string }).id === id) as unknown as { replies: { body: string }[] };
    expect(thread.replies.map(x => x.body)).toEqual(["On it, @Sar can you help?", "Thanks!"]);
    expect(await fb.createReply({ workspaceId: "ws-b", userId: "u-b", userName: "Bea", feedbackId: id, body: "cross-workspace" })).toBeNull();
  });
});

describe("batch 2: workflow conditions, access, usage analytics", () => {
  it("evaluates conditions on the input and on the previous step", async () => {
    const wf = await import("@/lib/server/workflows");
    const c = (operator: "contains" | "not_contains" | "is_empty" | "not_empty", value = "", field: "input" | "last" = "input") => ({ type: "condition" as const, field, operator, value, otherwise: "stop" as const });
    expect(wf.checkCondition(c("contains", "URGENT"), { input: "this is urgent", last: "" })).toBe(true);
    expect(wf.checkCondition(c("not_contains", "urgent"), { input: "this is urgent", last: "" })).toBe(false);
    expect(wf.checkCondition(c("not_empty", "", "last"), { input: "x", last: "  " })).toBe(false);
    expect(wf.checkCondition(c("is_empty", "", "last"), { input: "x", last: "" })).toBe(true);
  });

  it("skips the next steps (or stops) when a condition is not met, and hides role-limited automations", async () => {
    const wf = await import("@/lib/server/workflows");
    const steps = JSON.stringify([
      { type: "condition", field: "input", operator: "contains", value: "urgent", otherwise: "skip", skip: 1 },
      { type: "ai", instruction: "Never reached because the condition is false" },
      { type: "retrieve" }
    ]);
    const now = new Date().toISOString();
    await m.db.prepare("INSERT INTO automations (id, workspace_id, name, description, steps, access, created_at, updated_at) VALUES ('b2-auto-1', 'ws-a', 'Urgent only', '', ?, 'viewer', ?, ?)").run(steps, now, now);
    const run = await wf.runWorkflow({ workspaceId: "ws-a", role: "admin", userId: "u-admin", userName: "Ada Admin" }, "b2-auto-1", "just a normal note");
    expect(run.status).toBe("completed");
    expect(run.steps.map(s => s.status)).toEqual(["completed", "skipped", "completed"]);
    await m.db.prepare("INSERT INTO automations (id, workspace_id, name, description, steps, access, created_at, updated_at) VALUES ('b2-auto-2', 'ws-a', 'Admins only', '', ?, 'admin', ?, ?)").run(JSON.stringify([{ type: "retrieve" }]), now, now);
    expect((await wf.listTemplates("ws-a", "viewer")).some(t => t.key === "b2-auto-2")).toBe(false);
    expect((await wf.listTemplates("ws-a", "admin")).some(t => t.key === "b2-auto-2")).toBe(true);
    await expect(wf.runWorkflow({ workspaceId: "ws-a", role: "viewer", userId: "u-vic", userName: "Vic" }, "b2-auto-2", "hello")).rejects.toThrow(/higher role/);
  });

  it("records AI usage per workspace and reports totals, cost and performance", async () => {
    const u = await import("@/lib/server/usage");
    await u.recordUsage({ workspaceId: "ws-a", userId: "u-admin", feature: "chat" }, "gemini-test", 1000, 500, false);
    await u.recordUsage({ workspaceId: "ws-a", userId: "u-admin", feature: "workflow" }, "gemini-test", 200, 100, true);
    await u.recordUsage({ workspaceId: "ws-b", userId: "u-b", feature: "chat" }, "gemini-test", 9999, 9999, false);
    const a = await u.analytics("ws-a", 30);
    expect(a.totals.calls).toBe(2);
    expect(a.totals.tokens).toBe(1800);
    expect(a.totals.estCost).toBeGreaterThan(0);
    expect(a.byFeature.map(f => f.key).sort()).toEqual(["chat", "workflow"]);
    expect(a.workflows.total).toBeGreaterThanOrEqual(1);
    expect((await u.analytics("ws-c", 30)).totals.calls).toBe(0);
    expect(u.estimateTokens("12345678")).toBe(2);
  });
});

describe("batch 3: guardrails, data protection, lifecycle, drafting", () => {
  it("redacts blocked terms, including ones split across streamed chunks", async () => {
    const g = await import("@/lib/server/guardrails");
    const terms = g.parseTerms("Project Falcon\n\n  secret sauce ");
    expect(terms).toEqual(["Project Falcon", "secret sauce"]);
    expect(g.redact("About project falcon and SECRET SAUCE.", terms)).toBe("About [removed] and [removed].");
    const r = g.createRedactor(terms);
    let out = "";
    for (const c of ["Hello Proj", "ect Fal", "con is ", "great"]) out += r.push(c);
    out += r.flush();
    expect(out).toBe("Hello [removed] is great");
  });
  it("detects sensitive data without keeping it, and blocks only in block mode", async () => {
    const g = await import("@/lib/server/guardrails");
    const found = g.dlpScan("card 4111 1111 1111 1111 and password=hunter2 and 1234 5678 9012 3456");
    expect(found.map(f => f.type)).toContain("Payment card number");
    expect(JSON.stringify(found)).not.toContain("4111");
    expect(g.dlpScan("order 1234 5678 9012 3456")).toEqual([]); // fails the Luhn check
    expect(() => g.enforceDlp("block", ["password=hunter2"], "your message")).toThrow();
    expect(() => g.enforceDlp("warn", ["password=hunter2"], "your message")).not.toThrow();
    expect(() => g.enforceDlp("off", ["password=hunter2"], "your message")).not.toThrow();
  });
  it("round-trips the new workspace settings", async () => {
    const { getSettings, saveSettings } = await import("@/lib/server/settings");
    await saveSettings("ws-a", { brandVoice: "", model: "", blockedTerms: "Falcon\nOrion", dlpMode: "block", approvedTemplates: "Refund reply: ..." });
    const s = await getSettings("ws-a");
    expect(s.terms).toEqual(["Falcon", "Orion"]);
    expect(s.dlpMode).toBe("block");
    expect(s.approvedTemplates).toContain("Refund reply");
    expect((await getSettings("ws-b")).dlpMode).toBe("off");
  });
  it("keeps only valid steps from an AI-drafted automation", async () => {
    const { parseDraft } = await import("@/lib/server/automation-draft");
    const ok = parseDraft('Here: {"name":"Complaints","steps":[{"type":"retrieve"},{"type":"ai","instruction":"Draft a reply"},{"type":"action","connector":"slack","action":"x","params":{}},{"type":"approval","message":"Check it"},{"type":"condition","field":"last","operator":"not_empty","otherwise":"stop"}]}');
    expect("steps" in ok && ok.steps.map(s => s.type)).toEqual(["retrieve", "ai", "approval"]);
    expect("error" in parseDraft("no json here")).toBe(true);
  });
  it("stores agent lifecycle status", async () => {
    const m = await import("@/lib/server/db");
    await m.default.prepare("INSERT INTO agents (id, workspace_id, name, description, instructions, icon, use_knowledge, access, status, created_at, updated_at) VALUES ('ag-r','ws-a','R','','x','bot',0,'viewer','retired','t','t')").run();
    const row = (await m.default.prepare("SELECT status FROM agents WHERE id = 'ag-r'").get()) as { status: string };
    expect(row.status).toBe("retired");
  });
});

describe("chart blocks", () => {
  it("accepts valid chart JSON and rejects incomplete or mismatched data", async () => {
    const { parseChart } = await import("@/components/Chart");
    expect(parseChart('{"type":"bar","labels":["A","B"],"series":[{"name":"x","values":[1,2]}]}')?.type).toBe("bar");
    expect(parseChart('{"type":"heatmap","rows":["a"],"cols":["b"],"values":[[3]]}')?.type).toBe("heatmap");
    expect(parseChart('{"type":"bar","labels":["A","B"],"series":[{"values":[1]}]}')).toBeNull();
    expect(parseChart('{"type":"pie","labels":["A"')).toBeNull();
    expect(parseChart('{"type":"radar"}')).toBeNull();
  });
});

describe("batch 4: company memory, service desk, chart gaps", () => {
  it("keeps company memory per workspace and feeds it into prompts", async () => {
    const mem = await import("@/lib/server/memory");
    const { getSettings } = await import("@/lib/server/settings");
    expect(await mem.addFact("ws-a", "  ", "Ada")).toBeNull();
    const f = await mem.addFact("ws-a", "Our fiscal year starts on 1 April.", "Ada");
    expect(f?.fact).toContain("fiscal year");
    expect((await mem.listFacts("ws-b"))).toHaveLength(0);
    expect((await getSettings("ws-a")).promptExtras).toContain("fiscal year starts on 1 April");
    expect((await getSettings("ws-b")).promptExtras).not.toContain("fiscal");
    await mem.removeFact("ws-b", f!.id); // another workspace cannot delete it
    expect(await mem.listFacts("ws-a")).toHaveLength(1);
    await mem.removeFact("ws-a", f!.id);
    expect(await mem.listFacts("ws-a")).toHaveLength(0);
  });
  it("shows people only their own tickets, lets staff see and update all, and notifies on replies", async () => {
    const t = await import("@/lib/server/tickets");
    const fb = await import("@/lib/server/feedback");
    const now = new Date().toISOString();
    const viewer = { workspaceId: "ws-a", userId: "u-vic", userName: "Vic Viewer", role: "viewer" };
    const admin = { workspaceId: "ws-a", userId: "u-admin", userName: "Ada Admin", role: "admin" };
    const id = await t.createTicket(viewer, { category: "it", subject: "Laptop slow", body: "It takes ages to boot", priority: "high" });
    await t.createTicket(admin, { category: "hr", subject: "Admin ticket", body: "Staff-raised ticket", priority: "normal" });
    expect((await t.listTickets(viewer)).map(x => x.subject)).toEqual(["Laptop slow"]);
    expect((await t.listTickets(admin)).length).toBeGreaterThanOrEqual(2);
    expect((await t.listTickets({ ...viewer, workspaceId: "ws-b" }))).toHaveLength(0);
    expect(await t.setTicketStatus(viewer, id, "resolved")).toBe(false); // viewers cannot close
    expect(await t.addReply(admin, id, "Restart and tell me if it helps")).toBe(true);
    expect((await fb.listNotifications("ws-a", "u-vic")).unread).toBeGreaterThanOrEqual(1);
    expect(await t.addReply({ ...viewer, workspaceId: "ws-b" }, id, "cross")).toBe(false);
    expect(await t.setTicketStatus(admin, id, "resolved")).toBe(true);
    expect((await t.listTickets(viewer))[0].status).toBe("resolved");
    expect((await t.listTickets(viewer))[0].replies).toHaveLength(1);
  });
  it("leaves a gap for missing chart values instead of plotting zero", async () => {
    const { parseChart } = await import("@/components/Chart");
    const ok = parseChart('{"type":"line","labels":["A","B","C"],"series":[{"values":[1,null,3]}]}');
    expect(ok?.series?.[0].values).toEqual([1, null, 3]);
  });
});

describe("batch 5: agent tests, process mining, personal memory", () => {
  it("checks that answers contain the expected phrases", async () => {
    const { checkExpectations } = await import("@/lib/server/agent-runner");
    expect(checkExpectations("You get 20 days of Annual Leave.", "20 days, annual leave")).toEqual({ pass: true, missing: [] });
    expect(checkExpectations("No policy found", "20 days\nannual leave").missing).toEqual(["20 days", "annual leave"]);
    expect(checkExpectations("anything", "").pass).toBe(true);
  });
  it("keeps agent test cases per workspace, caps them, and removes only your own", async () => {
    const t = await import("@/lib/server/agent-tests");
    await m.db.prepare("INSERT INTO agents (id, workspace_id, name, description, instructions, icon, use_knowledge, access, status, created_at, updated_at) VALUES ('ag-t','ws-a','T','','x','bot',0,'viewer','active','t','t')").run();
    expect(await t.addTest("ws-b", "ag-t", "q", "")).toBeNull(); // not their agent
    for (let i = 0; i < t.MAX_TESTS; i++) expect(await t.addTest("ws-a", "ag-t", `question ${i}`, "x")).toBeTruthy();
    expect(await t.addTest("ws-a", "ag-t", "one too many", "")).toBeNull();
    const list = await t.listTests("ws-a", "ag-t");
    expect(list).toHaveLength(t.MAX_TESTS);
    await t.removeTest("ws-b", list[0].id);
    expect(await t.listTests("ws-a", "ag-t")).toHaveLength(t.MAX_TESTS);
    await t.removeTest("ws-a", list[0].id);
    expect(await t.listTests("ws-a", "ag-t")).toHaveLength(t.MAX_TESTS - 1);
  });
  it("mines workflow runs for completion, time, slowest step and where runs stop", async () => {
    const { mine } = await import("@/lib/server/mining");
    const steps = (a: string, b: string) => JSON.stringify([{ name: "Search", status: "completed", durationMs: 500 }, { name: "Draft", status: a, durationMs: 4000 }, { name: "Approve", status: b, durationMs: 0 }]);
    const [p] = mine([
      { workflow_name: "Reply", status: "completed", steps: steps("completed", "completed"), duration_ms: 5000 },
      { workflow_name: "Reply", status: "failed", steps: steps("failed", "pending"), duration_ms: 4500 },
      { workflow_name: "Reply", status: "waiting_approval", steps: steps("completed", "waiting"), duration_ms: null }
    ]);
    expect(p).toMatchObject({ name: "Reply", runs: 3, completed: 1, failed: 1, waiting: 1, completionRate: 33, avgSeconds: 5 });
    expect(p.slowestStep?.name).toBe("Draft");
    expect(p.stopsAt?.count).toBe(1);
  });
  it("saves 'remember that' notes privately per person", async () => {
    const um = await import("@/lib/server/user-memory");
    expect(um.parseRememberRequest("Remember that I prefer short answers.")).toBe("I prefer short answers");
    expect(um.parseRememberRequest("please remember: my team is finance")).toBe("my team is finance");
    expect(um.parseRememberRequest("I remember the old days")).toBeNull();
    await um.addUserFact("ws-a", "u-admin", "I prefer short answers");
    expect(await um.userMemoryBlock("ws-a", "u-admin")).toContain("short answers");
    expect(await um.userMemoryBlock("ws-a", "u-vic")).toBe(""); // another person never sees it
    expect(await um.userMemoryBlock("ws-b", "u-admin")).toBe("");
    const [f] = await um.listUserFacts("ws-a", "u-admin");
    await um.removeUserFact("ws-a", "u-vic", f.id);
    expect(await um.listUserFacts("ws-a", "u-admin")).toHaveLength(1);
    await um.removeUserFact("ws-a", "u-admin", f.id);
    expect(await um.listUserFacts("ws-a", "u-admin")).toHaveLength(0);
  });
  it("calculator is exact and refuses anything unsafe", async () => {
    const { calculate } = await import("@/lib/server/agent-tools");
    expect(calculate("(1200*12)/4")).toBe(3600);
    expect(calculate("2^3^2")).toBe(512);
    expect(calculate("-3 + 10%")).toBeCloseTo(-2.9);
    expect(calculate("max(2, sqrt(16)) * 1,000".replace("1,000", "1000"))).toBe(4000);
    for (const bad of ["process.exit(1)", "1/0", "(1+2", "constructor", "alert(1)", "1 +", "2**", "a=1"]) expect(() => calculate(bad)).toThrow();
  });
  it("runs a tool loop: model asks for tools, gets results, then answers; stops at the cap", async () => {
    const t = await import("@/lib/server/agent-tools");
    expect(t.parseToolCall('{"tool":"calculator","input":"1+1"}')).toEqual({ tool: "calculator", input: "1+1" });
    expect(t.parseToolCall("Plain answer")).toEqual({ final: "Plain answer" });
    const replies = ['{"tool":"calculator","input":"6*7"}', '{"tool":"current_date","input":""}', "The answer is 42."];
    const seen: string[] = [];
    const fake = { complete: async (msgs: { content: unknown }[]) => { seen.push(String(msgs[msgs.length - 1].content)); return replies.shift() as string; }, stream: async function* () { yield ""; } };
    const r = await t.runToolLoop(fake as never, [{ role: "user", content: "hi" }], { workspaceId: "ws-a", role: "admin" });
    expect(r.output).toBe("The answer is 42.");
    expect(r.steps.map(s => s.tool)).toEqual(["calculator", "current_date"]);
    expect(r.steps[0].output).toBe("42");
    expect(seen[1]).toContain("TOOL RESULT (calculator)");
    const looping = { complete: async () => '{"tool":"calculator","input":"1+1"}', stream: async function* () { yield ""; } };
    const r2 = await t.runToolLoop(looping as never, [{ role: "user", content: "hi" }], { workspaceId: "ws-a", role: "admin" });
    expect(r2.steps).toHaveLength(t.MAX_TOOL_STEPS);
    expect(await t.runTool("nope", "", { workspaceId: "ws-a", role: "admin" })).toContain("unknown tool");
  });
  it("search tool respects the caller's role and workspace", async () => {
    const t = await import("@/lib/server/agent-tools");
    await addDoc("ws-a", "tool-doc", "tool-secret.txt", "The zebrafruit launch budget is confidential.", "admin");
    const found: { id: string; name: string }[] = [];
    expect(await t.runTool("search", "zebrafruit launch budget", { workspaceId: "ws-a", role: "viewer" }, found)).not.toContain("zebrafruit");
    expect(await t.runTool("search", "zebrafruit launch budget", { workspaceId: "ws-b", role: "admin" }, found)).not.toContain("zebrafruit");
    expect(await t.runTool("search", "zebrafruit launch budget", { workspaceId: "ws-a", role: "admin" }, found)).toContain("zebrafruit");
    expect(found.map(f => f.name)).toContain("tool-secret.txt");
  });
  it("tool loop falls back to a plain answer when the model keeps returning nothing", async () => {
    const t = await import("@/lib/server/agent-tools");
    let n = 0;
    const fake = { complete: async (msgs: { content: unknown }[]) => (String(msgs[0].content).includes("PLAIN") ? "plain answer" : (n++, t.EMPTY_REPLY)), stream: async function* () { yield ""; } };
    const r = await t.runToolLoop(fake as never, [{ role: "system", content: "TOOLS" }, { role: "user", content: "x" }], { workspaceId: "ws-a", role: "admin" }, 4, [{ role: "system", content: "PLAIN" }, { role: "user", content: "x" }]);
    expect(r.output).toBe("plain answer");
    expect(n).toBe(2);
  });
  it("smart routing sends only short simple requests to the light model", async () => {
    const { routeModel } = await import("@/lib/server/settings");
    expect(routeModel({ model: "big", routing: "off" }, "hi")).toBe("big");
    expect(routeModel({ model: "big", routing: "auto" }, "What time is the office open?")).toBe("lite-x");
    expect(routeModel({ model: "big", routing: "auto" }, "Analyze our Q3 results")).toBe("big");
    expect(routeModel({ model: "big", routing: "auto" }, "x".repeat(300))).toBe("big");
    expect(routeModel({ model: "big", routing: "auto" }, "hi", { heavy: true })).toBe("big");
  });
  it("document ratings nudge search ranking and stay per workspace", async () => {
    const v = await import("@/lib/server/retrieval/votes");
    expect(v.voteFactor(undefined)).toBe(1);
    expect(v.voteFactor(100)).toBeCloseTo(1.4);
    expect(v.voteFactor(-100)).toBeCloseTo(0.6);
    await addDoc("ws-a", "vote-1", "vote-one.txt", "Parking permits are issued by facilities on request.", "viewer");
    await addDoc("ws-a", "vote-2", "vote-two.txt", "Parking permits are issued by facilities on request.", "viewer");
    const rank = async () => (await m.retrieval.retriever.search({ workspaceId: "ws-a", role: "admin", query: "parking permits facilities" })).map(p => p.documentId).filter(d => d.startsWith("vote-"));
    const before = await rank();
    const loser = before[0];
    for (const u of ["u1", "u2", "u3"]) await m.db.prepare("INSERT INTO doc_votes (workspace_id, document_id, user_id, vote, updated_at) VALUES ('ws-a', ?, ?, -1, ?)").run(loser, u, new Date().toISOString());
    const after = await rank();
    expect(after[0]).not.toBe(loser);
    expect((await v.voteTotals("ws-b")).size).toBe(0);
  });
  it("industry packs are installable and unique", async () => {
    const { AGENT_PACKS } = await import("@/lib/server/seed");
    const ids = AGENT_PACKS.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ["telecom", "healthcare", "retail", "manufacturing", "education"]) expect(ids).toContain(id);
    const names = AGENT_PACKS.flatMap(p => p.agents.map(a => a.name));
    expect(new Set(names).size).toBe(names.length);
  });
  it("scheduled sync needs the secret and re-syncs connected tools", async () => {
    const s = await import("@/lib/server/scheduled-sync");
    const secret = "a-long-enough-secret-123";
    expect(s.cronAuthorized(null, secret)).toBe(false);
    expect(s.cronAuthorized("Bearer wrong-wrong-wrong-wrong", secret)).toBe(false);
    expect(s.cronAuthorized(`Bearer ${secret}`, "")).toBe(false);
    expect(s.cronAuthorized(`Bearer short`, "short")).toBe(false);
    expect(s.cronAuthorized(`Bearer ${secret}`, secret)).toBe(true);
    await m.connectors.connect(admin, "sap").catch(() => undefined);
    const res = await s.syncAllConnectors();
    expect(res.some(r => r.connectorId === "sap" && r.workspaceId === "ws-a" && r.ok)).toBe(true);
  });
  it("audio attachments become audio parts for the model", async () => {
    const { buildMessages } = await import("@/lib/server/ai");
    const msgs = buildMessages({ system: "s", prompt: "Summarize the recording", context: [], audios: [{ name: "call.wav", data: "AAAA", format: "wav" }] });
    const content = msgs[msgs.length - 1].content as { type: string }[];
    expect(content.map(p => p.type)).toEqual(["text", "input_audio"]);
    expect(JSON.stringify(content[0])).toContain("call.wav");
  });
  it("recordings are accepted for the Knowledge hub only when small MP3/WAV", async () => {
    const { validateUpload, MAX_AUDIO_BYTES } = await import("@/lib/server/ingest");
    expect(validateUpload("call.mp3", 1000).mimeType).toBe("audio/mpeg");
    expect(validateUpload("call.WAV", 1000).mimeType).toBe("audio/wav");
    expect(() => validateUpload("call.mp3", MAX_AUDIO_BYTES + 1)).toThrow(/3\.5 MB/);
    expect(() => validateUpload("call.mp3", 0)).toThrow(/empty/);
    expect(() => validateUpload("movie.mp4", 1000)).toThrow(/not a supported/);
    const { transcribeAudio } = await import("@/lib/server/transcribe");
    await expect(transcribeAudio({ name: "notes.txt", buffer: Buffer.from("x"), workspaceId: "ws-a", userId: "u-admin" })).rejects.toThrow(/not an MP3 or WAV/);
  });
  it("daily workflow schedules: limits, ownership, and running with the creator's current role", async () => {
    const m = await import("@/lib/server/workflow-schedules");
    const admin = { workspaceId: "ws-a", userId: "u-admin", userName: "Admin", role: "admin" as const };
    await expect(m.addSchedule(admin, "no-such-workflow", "x")).rejects.toThrow(/exists/);
    const made = await m.addSchedule(admin, "actions", "Call notes: Ana will send the report by Friday.");
    expect((await m.listSchedules("ws-a")).some(x => x.id === made.id)).toBe(true);
    expect((await m.listSchedules("ws-b")).length).toBe(0);
    await expect(m.removeSchedule({ workspaceId: "ws-a", userId: "u-vic", role: "viewer" }, made.id)).rejects.toThrow(/Only the person/);
    await expect(m.removeSchedule({ workspaceId: "ws-b", userId: "u-admin", role: "admin" }, made.id)).rejects.toThrow(/not found/);
    const res = await m.runDueSchedules();
    const mine = res.find(r => r.id === made.id);
    expect(mine).toBeTruthy();
    expect((await m.listSchedules("ws-a")).find(x => x.id === made.id)?.lastRunAt).toBeTruthy();
    for (let i = 0; i < m.MAX_SCHEDULES; i++) await m.addSchedule(admin, "actions", "more " + i).catch(() => {});
    await expect(m.addSchedule(admin, "actions", "one too many")).rejects.toThrow(/at most/);
    await m.removeSchedule(admin, made.id);
    expect((await m.listSchedules("ws-a")).some(x => x.id === made.id)).toBe(false);
  });
  it("agent tasks can carry attached files: text is read, images/audio pass through, bad types are refused", async () => {
    const { readAttachments } = await import("@/lib/server/attachments");
    const txt = new File(["Budget is 5000 dollars"], "brief.txt", { type: "text/plain" });
    const png = new File([new Uint8Array([137, 80, 78, 71])], "pic.png", { type: "image/png" });
    const wav = new File([new Uint8Array([1, 2, 3, 4])], "call.wav", { type: "audio/wav" });
    const r = await readAttachments([txt, png, wav]);
    expect(r.attachments[0].text).toContain("5000");
    expect(r.images[0].dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(r.audios[0].format).toBe("wav");
    await expect(readAttachments([new File(["x"], "virus.exe")])).rejects.toThrow(/can't be attached/);
    await expect(readAttachments(Array.from({ length: 5 }, (_, i) => new File(["x"], `f${i}.txt`)))).rejects.toThrow(/at most 4/);
  });
  it("canvas reordering moves a step to the chosen gap", async () => {
    const { reorder } = await import("@/lib/client/reorder");
    const l = ["a", "b", "c", "d"];
    expect(reorder(l, 0, 2)).toEqual(["b", "a", "c", "d"]);
    expect(reorder(l, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(reorder(l, 1, 4)).toEqual(["a", "c", "d", "b"]);
    expect(reorder(l, 1, 2)).toBe(l);
    expect(reorder(l, 1, 1)).toBe(l);
    expect(reorder(l, 9, 0)).toBe(l);
    expect(l).toEqual(["a", "b", "c", "d"]);
  });
  it("workspace export has the right data, stays in one workspace and leaves out secrets", async () => {
    const { buildExport } = await import("@/lib/server/export");
    const a = await buildExport("ws-a", "Admin") as Record<string, unknown> & { counts: Record<string, number> };
    const b = await buildExport("ws-b", "Admin") as Record<string, unknown>;
    expect(a.app).toBe("NEXORA AI");
    expect(Array.isArray(a.documents)).toBe(true);
    expect(a).not.toHaveProperty("users");
    expect(a).not.toHaveProperty("sessions");
    const json = JSON.stringify(a);
    expect(json).not.toMatch(/password_hash|"embedding"/);
    const aDocs = (a.documents as { workspace_id: string }[]).map(d => d.workspace_id);
    expect(aDocs.every(w => w === "ws-a")).toBe(true);
    expect((b.documents as { workspace_id: string }[]).every(d => d.workspace_id === "ws-b")).toBe(true);
    expect(a.counts.documents).toBe((a.documents as unknown[]).length);
  });
  it("webhook links: secret shown once, hashed at rest, rate limited, runs as creator's current role", async () => {
    const h = await import("@/lib/server/workflow-hooks");
    const db = (await import("@/lib/server/db")).default;
    const admin = { workspaceId: "ws-a", userId: "u-admin", userName: "Admin", role: "admin" as const };
    await expect(h.createHook(admin, "nope")).rejects.toThrow(/exists/);
    const made = await h.createHook(admin, "actions");
    expect(made.token).toMatch(/^[0-9a-f]{64}$/);
    const row = (await db.prepare("SELECT token_hash as t FROM workflow_hooks WHERE id = ?").get(made.id)) as { t: string };
    expect(row.t).not.toBe(made.token);
    expect(JSON.stringify(await h.listHooks("ws-a"))).not.toContain(made.token);
    expect(await h.listHooks("ws-b")).toEqual([]);
    await expect(h.fireHook("short", "x")).rejects.toThrow(/Unknown/);
    await expect(h.fireHook("0".repeat(64), "x")).rejects.toThrow(/Unknown/);
    await expect(h.fireHook(made.token, "   ")).rejects.toThrow(/Send some text/);
    await expect(h.fireHook(made.token, "x".repeat(h.MAX_HOOK_INPUT + 1))).rejects.toThrow(/too long/);
    await db.prepare("UPDATE workflow_hooks SET window_start = ?, window_count = ? WHERE id = ?").run(new Date().toISOString(), h.MAX_CALLS_PER_HOUR, made.id);
    await expect(h.fireHook(made.token, "hello")).rejects.toThrow(/too often/);
    await expect(h.removeHook({ workspaceId: "ws-a", userId: "u-vic", role: "viewer" }, made.id)).rejects.toThrow(/Only the person/);
    await h.removeHook(admin, made.id);
    await expect(h.fireHook(made.token, "hello")).rejects.toThrow(/Unknown/);
  });
  it("service catalogue: starters, admin items stay in their workspace, answers are checked and turned into a ticket", async () => {
    const c = await import("@/lib/server/service-catalog");
    const starters = await c.listCatalog("ws-b");
    expect(starters.length).toBeGreaterThan(3);
    const item = starters.find(i => i.id === "starter-access")!;
    expect(() => c.composeRequest(item, { "System or tool": "CRM" })).toThrow(/Please answer/);
    const text = c.composeRequest(item, { "System or tool": "CRM", "Level of access": "Read only", "Reason": "Reporting" });
    expect(text).toBe("System or tool: CRM\nLevel of access: Read only\nReason: Reporting");
    await expect(c.addItem({ workspaceId: "ws-a", userName: "Admin" }, { name: "Room", description: "", category: "nope", priority: "normal", fields: [{ label: "Which?", required: true }] })).rejects.toThrow(/team/);
    await expect(c.addItem({ workspaceId: "ws-a", userName: "Admin" }, { name: "Room", description: "", category: "facilities", priority: "normal", fields: [] })).rejects.toThrow(/at least one/);
    const id = await c.addItem({ workspaceId: "ws-a", userName: "Admin" }, { name: "Book a room", description: "", category: "facilities", priority: "normal", fields: [{ label: "Which room?", required: true }, { label: " ", required: false }] });
    const a = await c.listCatalog("ws-a");
    expect(a.map(i => i.name)).toEqual(["Book a room"]);
    expect(a[0].fields).toEqual([{ label: "Which room?", required: true }]);
    expect((await c.listCatalog("ws-b")).some(i => i.name === "Book a room")).toBe(false);
    await expect(c.removeItem("ws-b", id)).rejects.toThrow(/not found/);
    await c.removeItem("ws-a", id);
    expect((await c.listCatalog("ws-a")).length).toBeGreaterThan(3);
  });
  it("website chat: off by default, answers only from public docs, refuses restricted docs, rate limited", async () => {
    const w = await import("@/lib/server/widget");
    const db = (await import("@/lib/server/db")).default;
    expect((await w.getWidget("ws-a")).enabled).toBe(false);
    await expect(w.widgetAnswer("0".repeat(36), "hello")).rejects.toThrow(/not available/);
    const key = await w.saveWidget("ws-a", { enabled: true, title: "Help", welcome: "Hi" });
    expect(key).toMatch(/^[0-9a-f]{36}$/);
    expect(await w.widgetTitle(key)).toEqual({ title: "Help", welcome: "Hi" });
    expect(await w.widgetTitle("nope")).toBeNull();
    // nothing is public yet, so there is nothing to answer from and the model is never asked
    expect((await w.widgetAnswer(key, "What are your opening hours?")).answer).toBe(w.NO_ANSWER);
    await expect(w.widgetAnswer(key, "  ")).rejects.toThrow(/Type a question/);
    await expect(w.widgetAnswer(key, "x".repeat(w.MAX_WIDGET_MESSAGE + 1))).rejects.toThrow(/under/);
    // restricted documents can never be made public
    const now = new Date().toISOString();
    await db.prepare("INSERT INTO documents (id, workspace_id, name, mime_type, size, content, source, access, folder, created_at) VALUES (?, ?, ?, 'text/plain', 5, 'secret', 'upload', 'admin', '', ?)").run("wdoc-admin", "ws-a", "Board notes.txt", now);
    await expect(w.setDocPublic("ws-a", "wdoc-admin", true)).rejects.toThrow(/open to everyone/);
    await expect(w.setDocPublic("ws-b", "wdoc-admin", true)).rejects.toThrow(/not found/);
    await w.saveWidget("ws-a", { enabled: false, title: "Help", welcome: "Hi" });
    await expect(w.widgetAnswer(key, "hello")).rejects.toThrow(/not available/);
    const newKey = await w.saveWidget("ws-a", { enabled: true, title: "Help", welcome: "Hi", newKey: true });
    expect(newKey).not.toBe(key);
    await expect(w.widgetAnswer(key, "hello")).rejects.toThrow(/not available/);
    await db.prepare("UPDATE website_chat SET window_start = ?, window_count = ? WHERE workspace_id = ?").run(new Date().toISOString(), w.MAX_WIDGET_PER_HOUR, "ws-a");
    await expect(w.widgetAnswer(newKey, "hello")).rejects.toThrow(/busy/);
    await db.prepare("DELETE FROM documents WHERE id = ?").run("wdoc-admin");
  });
  it("public-only search never returns documents that are not marked public", async () => {
    const db = (await import("@/lib/server/db")).default;
    const { retriever } = await import("@/lib/server/retrieval");
    const w = await import("@/lib/server/widget");
    const now = new Date().toISOString();
    for (const [id, name, pub] of [["pub-1", "Public FAQ.txt", 1], ["priv-1", "Private plan.txt", 0]] as const) {
      await db.prepare("INSERT INTO documents (id, workspace_id, name, mime_type, size, content, source, access, folder, public_web, created_at) VALUES (?, 'ws-a', ?, 'text/plain', 5, 'x', 'upload', 'viewer', '', ?, ?)").run(id, name, pub, now);
      await db.prepare("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, 'ws-a', 0, ?)").run("c-" + id, id, "Zebrafruit opening hours are nine to five. Zebrafruit refunds take ten days.");
    }
    const pubOnly = await retriever.search({ workspaceId: "ws-a", role: "viewer", query: "zebrafruit opening hours", publicOnly: true });
    expect(pubOnly.length).toBeGreaterThan(0);
    expect(pubOnly.every(p => p.documentId === "pub-1")).toBe(true);
    const everything = await retriever.search({ workspaceId: "ws-a", role: "viewer", query: "zebrafruit opening hours" });
    expect(everything.some(p => p.documentId === "priv-1")).toBe(true);
    await w.setDocPublic("ws-a", "priv-1", true);
    await w.setDocPublic("ws-a", "priv-1", false);
    await db.prepare("DELETE FROM chunks WHERE id IN ('c-pub-1','c-priv-1')").run();
    await db.prepare("DELETE FROM documents WHERE id IN ('pub-1','priv-1')").run();
  });
});

describe("self sign-up", () => {
  it("creates a Viewer in the main workspace, and refuses a duplicate email", async () => {
    const { createViewerAccount, signupOpen } = await import("@/lib/server/signup");
    const db = (await import("@/lib/server/db")).default;
    const r = await createViewerAccount("New Person", "new.person@x.test", "longenough1");
    expect(r.ok).toBe(true);
    if (r.ok) {
      const m = (await db.prepare("SELECT role FROM memberships WHERE user_id = ?").get(r.userId)) as { role: string };
      expect(m.role).toBe("viewer");
      const u = (await db.prepare("SELECT password_hash as hash FROM users WHERE id = ?").get(r.userId)) as { hash: string };
      expect(u.hash.startsWith("scrypt$")).toBe(true);
    }
    const again = await createViewerAccount("Someone", "new.person@x.test", "longenough1");
    expect(again.ok).toBe(false);
    process.env.NEXORA_SIGNUP = "off";
    expect(signupOpen()).toBe(false);
    delete process.env.NEXORA_SIGNUP;
    expect(signupOpen()).toBe(true);
  });
});

describe("sign in with Google (account rules)", () => {
  it("creates a Viewer for a new verified email, signs in an existing one, and refuses paused accounts", async () => {
    const { userForGoogle } = await import("@/lib/server/google-auth");
    const db = (await import("@/lib/server/db")).default;
    const created = await userForGoogle({ email: "g.new@x.test", name: "Gina" });
    expect(created.ok && created.created).toBe(true);
    if (created.ok) {
      expect(((await db.prepare("SELECT role FROM memberships WHERE user_id = ?").get(created.userId)) as { role: string }).role).toBe("viewer");
      const again = await userForGoogle({ email: "g.new@x.test", name: "Gina" });
      expect(again.ok && !again.created && again.userId === created.userId).toBe(true);
      await db.prepare("UPDATE users SET active = 0 WHERE id = ?").run(created.userId);
      expect((await userForGoogle({ email: "g.new@x.test", name: "Gina" })).ok).toBe(false);
    }
    process.env.NEXORA_SIGNUP = "off";
    expect((await userForGoogle({ email: "g.closed@x.test", name: "Closed" })).ok).toBe(false);
    delete process.env.NEXORA_SIGNUP;
  });
});

describe("search everywhere", () => {
  it("finds synced email and CRM items, filters by kind, and hides restricted items from viewers", async () => {
    const { searchEverywhere } = await import("@/lib/server/everywhere");
    await m.connectors.connect(admin, "microsoft365");
    await m.connectors.sync(admin, "microsoft365");
    await m.connectors.connect(admin, "salesforce");
    await m.connectors.sync(admin, "salesforce");
    const all = await searchEverywhere({ workspaceId: "ws-a", role: "admin", query: "onboarding budget approval CEO" });
    expect(all.some(h => h.kind === "email")).toBe(true);
    const emailsOnly = await searchEverywhere({ workspaceId: "ws-a", role: "admin", query: "onboarding budget approval CEO", kind: "email" });
    expect(emailsOnly.length).toBeGreaterThan(0);
    expect(emailsOnly.every(h => h.kind === "email")).toBe(true);
    const crm = await searchEverywhere({ workspaceId: "ws-a", role: "editor", query: "Acme renewal discount", kind: "crm" });
    expect(crm.some(h => /Acme/.test(h.name))).toBe(true);
    const viewerSees = await searchEverywhere({ workspaceId: "ws-a", role: "viewer", query: "compensation bands bonus targets" });
    expect(viewerSees.some(h => /Compensation/.test(h.name))).toBe(false);
    const viewerCrm = await searchEverywhere({ workspaceId: "ws-a", role: "viewer", query: "Acme renewal discount", kind: "crm" });
    expect(viewerCrm.length).toBe(0);
    await m.connectors.disconnect(admin, "microsoft365");
    await m.connectors.disconnect(admin, "salesforce");
  });
});
