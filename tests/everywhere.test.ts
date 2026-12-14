import { describe, expect, it } from "vitest";
import { kindOf } from "@/lib/everywhere-kinds";

describe("search everywhere kinds", () => {
  it("groups tools into email, meeting, chat, crm, ticket and file", () => {
    expect(kindOf("microsoft365", "[Microsoft 365] Outlook · Weekly update to the CEO")).toBe("email");
    expect(kindOf("google", "[Google Workspace] Calendar · Pilot kickoff meeting")).toBe("meeting");
    expect(kindOf("microsoft365", "[Microsoft 365] Teams · Customer Support channel highlights")).toBe("chat");
    expect(kindOf("slack", "[Slack] #finance · onboarding budget")).toBe("chat");
    expect(kindOf("salesforce", "[Salesforce] Opportunity · Acme")).toBe("crm");
    expect(kindOf("jira", "[Jira] NEX-101")).toBe("ticket");
    expect(kindOf("upload", "Travel policy.pdf")).toBe("file");
    expect(kindOf("sap", "[SAP] FY2026 budget")).toBe("file");
  });
});
