/** Types shared by the browser UI and the API routes. Contains no secrets and no server code. */
export type Source = { id: string; name: string };

export type DocumentSummary = {
  id: string; name: string; mimeType: string; size: number; createdAt: string; chunks: number; source: string; access: "viewer" | "editor" | "admin"; folder?: string; owner?: string; verifiedAt?: string | null; verifiedBy?: string | null; reviewBy?: string | null;
};

export type Agent = {
  id: string; name: string; description: string; instructions: string; useKnowledge: boolean; useTools?: boolean; access?: "viewer" | "editor" | "admin"; status?: "draft" | "active" | "retired";
  createdAt?: string; updatedAt?: string; runs?: number;
};

export type AgentTrace = { ms: number; model: string; knowledge: boolean; passages: number; promptTokens: number; outputTokens: number; retrievalMs: number; modelMs: number; steps?: { tool: string; input: string; output: string; ms: number }[] };
export type AgentRun = { id: string; task: string; output: string; status: string; sources: Source[]; trace?: AgentTrace; createdAt: string };

export type ChatMessage = { id?: string; role: "user" | "assistant"; content: string; sources?: Source[]; error?: boolean };
export type Conversation = { id: string; title: string; updatedAt: string; messages?: number };

export type StepDef =
  | { type: "retrieve"; name?: string }
  | { type: "ai"; name?: string; instruction: string; retries?: number }
  | { type: "condition"; name?: string; field: "input" | "last"; operator: "contains" | "not_contains" | "is_empty" | "not_empty"; value?: string; otherwise: "skip" | "stop"; skip?: number }
  | { type: "approval"; name?: string; message: string }
  | { type: "action"; name?: string; connector: string; action: string; params: Record<string, string> };

export type WorkflowTemplate = {
  id?: string; key: string; name: string; description: string; placeholder: string; icon: string; steps: StepDef[]; builtin: boolean; version?: number; access?: "viewer" | "editor" | "admin";
};
export type StepStatus = "pending" | "running" | "completed" | "failed" | "waiting" | "skipped";
export type WorkflowStep = { name: string; type: StepDef["type"]; status: StepStatus; durationMs: number; detail?: string; output?: string; attempts?: number };
export type RunStatus = "running" | "waiting_approval" | "completed" | "failed" | "rejected";
export type WorkflowRun = {
  id: string; workflowKey: string | null; workflowName: string; status: RunStatus | string; input: string; output: string;
  sources: Source[]; steps: WorkflowStep[]; durationMs: number | null; createdAt: string; error?: string;
};

export type TeamStep = { agent: string; task: string; output: string; sources: Source[]; durationMs: number; status: "completed" | "failed"; error?: string };
export type TeamRun = {
  id: string; goal: string; status: string; plan: { agent: string; task: string }[]; trace: TeamStep[]; output: string;
  sources: Source[]; durationMs: number | null; createdAt: string; proposals?: number;
};

export type ApprovalItem = {
  id: string; kind: string; title: string; summary: string; payload: Record<string, unknown>; status: "pending" | "approved" | "rejected";
  sourceType: string; sourceId: string; requestedByName: string | null; decidedByName: string | null; decisionNote: string;
  createdAt: string; decidedAt: string | null;
};

export type Member = { id: string; name: string; email: string; role: "viewer" | "editor" | "admin"; active: boolean; signedIn?: boolean; superAdmin?: boolean; createdAt: string };
export type AuditEvent = { id: string; userName: string | null; action: string; target: string; detail: string; createdAt: string };
export type SessionInfo = {
  needsSetup: boolean; signupOpen?: boolean; googleEnabled?: boolean; isSuperAdmin?: boolean; user: { id: string; name: string; email: string } | null; role?: "viewer" | "editor" | "admin";
  workspace?: { id: string; name: string }; workspaces?: { id: string; name: string; role: string }[];
};

export type AiStatus = { configured: boolean; model: string; provider: string };

export type Usage = { days: number; chats: string[]; agentRuns: string[]; teamRuns: string[]; workflowRuns: string[]; uploads: string[] };

export type Stats = {
  workspace: string; documents: number; chunks: number; agents: number; agentRuns: number; workflows: number; conversations: number;
  teamRuns: number; connections: number; pendingApprovals: number;
  search: { model: string; kind: "local" | "openai"; passages: number; embedded: number };
  latestDocs: { id: string; name: string; createdAt: string }[];
  latestRuns: { id: string; name: string; status: string; createdAt: string }[];
  ai: AiStatus;
  usage?: Usage;
};

export type ConnectorStatus = "planned" | "available" | "connected";
export type ConnectorAction = {
  id: string; label: string; description: string; fields: { name: string; label: string; placeholder?: string; multiline?: boolean }[];
};
export type Connector = {
  id: string; name: string; vendor: string; description: string; mark: string; capabilities: string[];
  phase: number; status: ConnectorStatus; mode?: "sandbox" | "live"; connectedAt?: string; lastSyncAt?: string;
  lastSyncSummary?: string; documents?: number; actions?: ConnectorAction[];
};
export type ActionLogEntry = {
  id: string; connectorId: string; action: string; params: Record<string, string>; result: { id: string; summary: string }; mode: string; createdAt: string;
};

export type FeedbackCategory = "idea" | "bug" | "praise";
export type FeedbackStatus = "new" | "planned" | "done";
export type FeedbackPerson = { id: string; name: string; role: string };
export type FeedbackReply = { id: string; userId: string; userName: string; body: string; mentions: { id: string; name: string }[]; createdAt: string };
export type FeedbackMessage = {
  id: string; userId: string; userName: string; category: FeedbackCategory; status: FeedbackStatus; body: string;
  mentions: { id: string; name: string }[]; createdAt: string; likes: number; liked: boolean; replies: FeedbackReply[];
};
export type FeedbackData = { messages: FeedbackMessage[]; people: FeedbackPerson[]; canTriage: boolean };
export type AppNotification = { id: string; kind: string; title: string; body: string; link: string; readAt: string | null; createdAt: string };
export type NotificationData = { items: AppNotification[]; unread: number };
