import "server-only";
import type { Connector } from "@/lib/types";
import { SAMPLES, type SampleItem } from "@/lib/server/connectors/samples";

/**
 * Connector registry — the single place enterprise integrations plug into NEXORA.
 *
 * Six connectors (Slack, Jira, Google Workspace, Microsoft 365, Salesforce, SAP) ship as SANDBOX
 * drivers: they sync realistic sample data and "run" actions into a local sandbox log, so the whole
 * product can be tried without company accounts. Nothing is ever sent to a real system, and the UI
 * says so everywhere.
 *
 * To go live, implement `ConnectorDriver` with mode "live" (OAuth 2.0 with admin consent, encrypted
 * token storage, real API calls), register it, and it replaces the sandbox driver. Sync, search,
 * approvals and audit already work with any driver.
 */
export type ActionField = { name: string; label: string; placeholder?: string; multiline?: boolean };
export type ActionSpec = { id: string; label: string; description: string; fields: ActionField[] };
export type ActionResult = { id: string; summary: string };

export interface ConnectorDriver {
  id: string;
  mode: "sandbox" | "live";
  /** Returns the current snapshot of items to index into the Knowledge hub. */
  sync(args: { workspaceId: string; created: SampleItem[] }): Promise<SampleItem[]>;
  actions: ActionSpec[];
  runAction(actionId: string, params: Record<string, string>): Promise<ActionResult>;
}

const drivers = new Map<string, ConnectorDriver>();
export function registerConnector(driver: ConnectorDriver) { drivers.set(driver.id, driver); }
export function getDriver(id: string) { return drivers.get(id); }

const ACTIONS: Record<string, ActionSpec[]> = {
  slack: [{ id: "post_message", label: "Post a message", description: "Post a message to a Slack channel.", fields: [
    { name: "channel", label: "Channel", placeholder: "#nexora-pilot" }, { name: "message", label: "Message", multiline: true }] }],
  jira: [{ id: "create_issue", label: "Create an issue", description: "Create a Jira issue in a project.", fields: [
    { name: "project", label: "Project key", placeholder: "NEX" }, { name: "summary", label: "Summary" }, { name: "description", label: "Description", multiline: true }] }],
  google: [{ id: "create_event", label: "Create a calendar event", description: "Add an event to Google Calendar.", fields: [
    { name: "title", label: "Title" }, { name: "when", label: "When", placeholder: "Next Monday 10:00" }, { name: "attendees", label: "Attendees", placeholder: "sara@acme.example, omar@acme.example" }] }],
  microsoft365: [{ id: "send_email", label: "Send an email", description: "Send an email from Outlook.", fields: [
    { name: "to", label: "To", placeholder: "ceo@acme.example" }, { name: "subject", label: "Subject" }, { name: "body", label: "Body", multiline: true }] }],
  salesforce: [{ id: "update_opportunity", label: "Update an opportunity", description: "Change a Salesforce opportunity stage and add a note.", fields: [
    { name: "opportunity", label: "Opportunity", placeholder: "Acme Manufacturing renewal" }, { name: "stage", label: "New stage", placeholder: "Closed Won" }, { name: "note", label: "Note", multiline: true }] }],
  sap: [{ id: "create_requisition", label: "Create a purchase requisition", description: "Raise a purchase requisition in SAP.", fields: [
    { name: "item", label: "Item" }, { name: "amount", label: "Amount (USD)", placeholder: "18000" }, { name: "justification", label: "Justification", multiline: true }] }]
};

const PREFIX: Record<string, string> = { slack: "SLK", jira: "NEX", google: "GCAL", microsoft365: "MAIL", salesforce: "SFDC", sap: "PR" };

function sandboxDriver(id: string): ConnectorDriver {
  let counter = 100;
  return {
    id, mode: "sandbox", actions: ACTIONS[id] || [],
    async sync({ created }) { return [...SAMPLES[id].items, ...created]; },
    async runAction(actionId, params) {
      const spec = (ACTIONS[id] || []).find(a => a.id === actionId);
      if (!spec) throw new Error("Unknown action.");
      counter += 1;
      const ref = `${PREFIX[id]}-SANDBOX-${Date.now().toString(36).slice(-4).toUpperCase()}${counter}`;
      const first = Object.values(params)[0] || "";
      return { id: ref, summary: `${spec.label}: ${String(first).slice(0, 80)}` };
    }
  };
}
for (const id of Object.keys(SAMPLES)) registerConnector(sandboxDriver(id));

type CatalogEntry = Omit<Connector, "status" | "mode" | "connectedAt" | "lastSyncAt" | "lastSyncSummary" | "documents" | "actions">;
const CATALOG: CatalogEntry[] = [
  { id: "microsoft365", name: "Microsoft 365", vendor: "Microsoft", mark: "M", phase: 4, description: "Outlook, SharePoint, Teams and OneDrive", capabilities: ["Index SharePoint & OneDrive files", "Search Outlook and Teams", "Send email (with approval)"] },
  { id: "google", name: "Google Workspace", vendor: "Google", mark: "G", phase: 4, description: "Gmail, Drive, Docs and Calendar", capabilities: ["Index Drive and Docs", "Calendar context", "Create events (with approval)"] },
  { id: "slack", name: "Slack", vendor: "Salesforce", mark: "#", phase: 4, description: "Messages, channels and team knowledge", capabilities: ["Search channels", "Post messages (with approval)", "Channel-level access levels"] },
  { id: "salesforce", name: "Salesforce", vendor: "Salesforce", mark: "S", phase: 4, description: "CRM records, accounts and opportunities", capabilities: ["Account & opportunity context", "Update records (with approval)"] },
  { id: "jira", name: "Jira & Confluence", vendor: "Atlassian", mark: "A", phase: 4, description: "Jira issues and Confluence knowledge", capabilities: ["Index issues", "Create issues (with approval)"] },
  { id: "sap", name: "SAP", vendor: "SAP", mark: "SAP", phase: 4, description: "ERP and operational business data", capabilities: ["Read ERP summaries (admin-only)", "Raise requisitions (with approval)"] },
  { id: "hubspot", name: "HubSpot", vendor: "HubSpot", mark: "H", phase: 4, description: "CRM, contacts and sales activity", capabilities: ["Contact & deal context"] },
  { id: "servicenow", name: "ServiceNow", vendor: "ServiceNow", mark: "N", phase: 4, description: "IT service management and employee workflows", capabilities: ["Ticket context", "Create tickets with approval"] }
];

export function catalog() { return CATALOG; }
