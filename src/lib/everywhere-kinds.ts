/** Groups items from different tools into the few kinds people think in. Pure, shared by server and browser. */
export const KINDS = ["email", "meeting", "chat", "crm", "ticket", "file"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = { email: "Emails", meeting: "Meetings", chat: "Chat", crm: "CRM", ticket: "Tickets", file: "Files" };

export function kindOf(source: string, name: string): Kind {
  const n = name.toLowerCase();
  if (source === "salesforce") return "crm";
  if (source === "jira") return "ticket";
  if (source === "slack") return "chat";
  if (n.includes("outlook") || n.includes("gmail") || n.includes("subject:")) return "email";
  if (n.includes("calendar") || n.includes("meeting") || n.includes("kickoff")) return "meeting";
  if (n.includes("teams")) return "chat";
  return "file"; // uploads, Drive, SharePoint, OneDrive, SAP records
}
