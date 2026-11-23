import type { Role } from "@/lib/permissions";

/**
 * SANDBOX sample data. Each connector ships a small, realistic data set about a fictional company
 * ("Acme") so the whole experience — sync, search, agents, approvals — can be tried without any
 * real company account. Replace a sandbox driver with a live one to use real systems.
 */
export type SampleItem = { externalId: string; title: string; body: string; access: Role };

export const SAMPLES: Record<string, { label: string; items: SampleItem[] }> = {
  slack: {
    label: "Slack",
    items: [
      { externalId: "C-nexora-pilot-1", access: "viewer", title: "#nexora-pilot · launch thread",
        body: "Sara: Pilot kickoff for the Dhaka office is booked for the first Monday of next month. 40 employees are confirmed.\nOmar: IT still needs the SSO request approved before we can create accounts.\nSara: The success metric is 30 percent faster answers to internal policy questions. We will survey users at week 4 and week 8.\nMina: Support hours will be 9am to 6pm Dhaka time. Escalations go to the #it-help channel." },
      { externalId: "C-finance-1", access: "viewer", title: "#finance · onboarding budget",
        body: "Rafi: The onboarding budget for the pilot has not been approved by finance yet. Without it we cannot pay for training sessions or the extra support contractor.\nLena: I will raise it at Thursday's budget review. Please send me the one-page cost summary.\nRafi: Sent. Total ask is 18,000 USD covering training, a part-time support contractor and licences." },
      { externalId: "C-it-help-1", access: "viewer", title: "#it-help · laptop encryption reminder",
        body: "IT: Reminder that every laptop must have full disk encryption turned on before it can join the pilot. Passwords must be rotated every 90 days. Report phishing emails within one hour using the Report button.\nTarek: Three pilot laptops still show encryption as off. We are fixing them this week." },
      { externalId: "C-sales-1", access: "viewer", title: "#sales · Salesforce renewal",
        body: "Omar: The Salesforce renewal is due at the end of the quarter. Vendor is asking for a 7 percent price increase.\nSara: Let's ask for a multi-year discount instead and compare against the HubSpot quote." }
    ]
  },
  jira: {
    label: "Jira",
    items: [
      { externalId: "NEX-101", access: "viewer", title: "NEX-101 · Approve SSO for pilot users",
        body: "Status: In review. Priority: High. Assignee: Omar.\nThe pilot needs single sign-on connected to the company identity provider so 40 employees can sign in without separate passwords. Blocked by the security review of the identity provider settings. Target date: before pilot kickoff." },
      { externalId: "NEX-102", access: "viewer", title: "NEX-102 · Encrypt remaining pilot laptops",
        body: "Status: In progress. Priority: High. Assignee: Tarek.\nThree of the 40 pilot laptops do not have full disk encryption enabled, which violates the security handbook. Fix and attach screenshots as evidence. Due: this week." },
      { externalId: "NEX-103", access: "viewer", title: "NEX-103 · Prepare pilot training sessions",
        body: "Status: To do. Priority: Medium. Assignee: Mina.\nCreate two 45-minute training sessions for pilot users covering search, agents and workflows. Depends on the onboarding budget approval (NEX-110)." },
      { externalId: "NEX-110", access: "viewer", title: "NEX-110 · Onboarding budget approval",
        body: "Status: Blocked. Priority: High. Assignee: Rafi.\nFinance has not approved the 18,000 USD onboarding budget. Training (NEX-103) and the support contractor cannot start until this is approved. Escalation owner: Lena." }
    ]
  },
  google: {
    label: "Google Workspace",
    items: [
      { externalId: "doc-pilot-plan", access: "viewer", title: "Drive · Nexora Pilot Plan (Google Doc)",
        body: "Goal: prove that an AI workspace gives employees 30 percent faster answers to internal policy questions.\nScope: 8 weeks, 40 employees, Dhaka office.\nPhases: Week 1 setup and training, weeks 2 to 7 active use, week 8 review.\nRisks: onboarding budget not approved, SSO approval pending, three laptops not encrypted.\nOwners: Sara (programme), Omar (IT), Mina (support), Rafi (finance)." },
      { externalId: "sheet-pilot-users", access: "viewer", title: "Drive · Pilot user list (Google Sheet)",
        body: "40 pilot users across Customer Support (14), Sales (10), Finance (6), HR (5) and IT (5). Each row lists name, department, manager and laptop encryption status. Three laptops in Customer Support are flagged as not encrypted." },
      { externalId: "cal-kickoff", access: "viewer", title: "Calendar · Pilot kickoff meeting",
        body: "Pilot kickoff meeting, first Monday of next month, 10:00 Dhaka time. Attendees: Sara, Omar, Mina, Rafi, Lena. Agenda: confirm scope, review risks, confirm owners and the week 4 survey date." },
      { externalId: "doc-travel", access: "viewer", title: "Drive · Travel and expenses guide (Google Doc)",
        body: "Employees may book economy flights for trips under 6 hours. Hotels are capped at 180 USD per night. Meals are reimbursed up to 60 USD per day with receipts. Expense reports are due within 14 days of returning." }
    ]
  },
  microsoft365: {
    label: "Microsoft 365",
    items: [
      { externalId: "mail-ceo-update", access: "viewer", title: "Outlook · Weekly update to the CEO",
        body: "Subject: Nexora pilot weekly update.\nThe pilot is on track for kickoff. Two blockers need your attention: the SSO approval (NEX-101) and the 18,000 USD onboarding budget (NEX-110). We recommend approving both this week to protect the timeline." },
      { externalId: "sp-security-policy", access: "viewer", title: "SharePoint · Information security policy",
        body: "All company laptops must use full disk encryption. Passwords must be rotated every 90 days and may not be reused. Phishing must be reported within one hour. Customer data may only be stored in approved company systems." },
      { externalId: "teams-support", access: "viewer", title: "Teams · Customer Support channel highlights",
        body: "Support agents report spending around 20 minutes finding answers to HR and expense policy questions. They would like a single place to ask and get a sourced answer. Fourteen support agents are in the pilot." },
      { externalId: "onedrive-hr", access: "admin", title: "OneDrive · Compensation bands 2026 (HR, restricted)",
        body: "RESTRICTED to administrators. Salary bands for 2026: Support Associate 1, Support Lead 2, Account Executive 3, Finance Analyst 3. Bonus targets range from 5 to 12 percent. Do not share outside HR leadership." }
    ]
  },
  salesforce: {
    label: "Salesforce",
    items: [
      { externalId: "opp-acme-renewal", access: "editor", title: "Opportunity · Acme Manufacturing renewal",
        body: "Stage: Negotiation. Amount: 240,000 USD. Close date: end of quarter. Owner: Omar.\nThe customer asked for a 5 percent discount and a two-year term. Competing quote from another vendor is 10 percent lower. Next step: send revised proposal." },
      { externalId: "opp-blue-bank", access: "editor", title: "Opportunity · Blue Bank expansion",
        body: "Stage: Proposal sent. Amount: 410,000 USD. Close date: next quarter. Owner: Sara.\nBlue Bank wants an AI workspace pilot for 120 users. Security questionnaire is outstanding. Decision maker: CIO." },
      { externalId: "acct-green-foods", access: "editor", title: "Account · Green Foods Ltd",
        body: "Customer since 2022. Annual spend 96,000 USD. Health score: At risk. Last contact 71 days ago. Open support cases: 3 (two older than 30 days). Recommended action: executive check-in call." }
    ]
  },
  sap: {
    label: "SAP",
    items: [
      { externalId: "budget-2026", access: "admin", title: "SAP · FY2026 budget overview (restricted)",
        body: "RESTRICTED to administrators. Total operating budget 4.2 million USD. IT and digital: 620,000 USD, of which 140,000 USD is unallocated. The proposed onboarding budget of 18,000 USD for the Nexora pilot fits inside the unallocated IT amount." },
      { externalId: "po-licences", access: "admin", title: "SAP · Purchase orders · software licences",
        body: "PO 450012: Productivity licences, 40 seats, 6,400 USD, approved. PO 450019: AI workspace pilot licences, 40 seats for 8 weeks, 5,200 USD, awaiting approval. Vendor payment terms: net 30." },
      { externalId: "inv-vendor-q3", access: "admin", title: "SAP · Vendor invoices Q3",
        body: "Invoice 88121 from Cloud Hosting Ltd, 12,300 USD, due in 9 days. Invoice 88144 from Training Partners, 4,750 USD, overdue by 5 days. Three invoices are pending three-way match." }
    ]
  }
};
