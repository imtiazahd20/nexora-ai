# Start here — run NEXORA on your Mac (no coding needed)

You only do steps 1–3 once. After that, starting NEXORA is one double-click.

## Step 1 — Install Node.js (one time, ~3 minutes)

Node.js is the free engine that runs NEXORA.

1. Go to **https://nodejs.org**
2. Click the big **LTS** download button (LTS = the stable version).
3. Open the downloaded file and click **Continue → Agree → Install**. Enter your Mac password if asked.

To check it worked: open **Terminal** (press `⌘ Command` + `Space`, type *Terminal*, press Enter), type `node -v` and press Enter. You should see something like `v22.x.x`.

## Step 2 — Start NEXORA

1. Open the **nexora-ai** folder on your Desktop.
2. Double-click **Start NEXORA.command**.
   - If your Mac says it *“cannot be opened because it is from an unidentified developer”*: right-click the file → **Open** → **Open**. You only need to do this once.
3. The first time, it installs NEXORA's building blocks (1–3 minutes). Then your browser opens **http://localhost:3000**.

Keep the Terminal window open while you use NEXORA. Closing it stops NEXORA.

## Step 3 — Connect your AI key (one time)

Without a key, the Knowledge hub works but the assistant, agents and workflows show “AI key missing”.

1. Get a key at **https://platform.openai.com/api-keys** → **Create new secret key**. Copy it (it starts with `sk-`). Your OpenAI account needs a little credit.
2. In the **nexora-ai** folder, find the file **.env.local**. It's hidden: press `⌘ Command` + `Shift` + `.` (period) in Finder to show hidden files.
3. Right-click **.env.local** → **Open With → TextEdit**.
4. Paste your key right after `OPENAI_API_KEY=` (no spaces), so it looks like `OPENAI_API_KEY=sk-...`. Save (`⌘ Command` + `S`) and close.
5. Restart NEXORA: close the Terminal window, then double-click **Start NEXORA.command** again.

The top bar now shows a green **AI connected** label.

## First time in the app: create your admin account

The first time you open NEXORA it asks you to **create your admin account** (name, email, password). You are the workspace admin. Later, open **Governance → Team & roles** to add teammates and choose what each person can do (Viewer, Editor, Admin). You sign in with that email and password each time.

## Try the demo (10 minutes)

1. **Integrations** → click **Connect sandbox** on Slack, Jira, SAP and the others. Each fills your Knowledge hub with sample company data (a fictional "Nexora pilot"). Nothing connects to your real accounts.
2. **Knowledge hub** → upload your own file too. Use **Test search**: it shows whether each result matched by exact words, by meaning, or both.
3. **AI assistant** → ask "What is blocking the Nexora pilot?" Answers list their sources.
4. **Agent teams** → click an example goal and **Run team**. A team lead plans, four starter agents hand work to each other, and you get one answer. If you ask for a Jira issue, it is proposed, not sent.
5. **Approvals** → approve or reject the proposal. Approved actions appear under **Integrations → Sandbox activity**.
6. **Workflow lab** → run **Escalate a risk to Jira**. It pauses until you approve it in **Approvals**, then finishes. Try **Build an automation** to make your own.
7. **Governance** → see the team list, roles and the audit log. Add a *Viewer* and sign in as them: they cannot see admin-only documents (for example the SAP budget).

Steps 3–6 need the AI key from Step 3. Steps 1, 2 and 7 work without it.

## Stopping and starting

- **Stop:** close the Terminal window (or press `Control` + `C` in it).
- **Start again:** double-click **Start NEXORA.command**.
- Your documents, chats, agents and runs are kept in the `data` and `uploads` folders.

## Safety (please read)

- NEXORA runs **only on your computer** and is not reachable from other devices.
- It has sign-in, roles and separate workspaces, but **no single sign-on, encryption at rest or security review yet** — don't upload regulated or highly confidential documents, and don't put it on the internet.
- The connectors use **sample data**; nothing is sent to real Slack, Jira, Google, Microsoft, Salesforce or SAP accounts.
- If you forget your admin password there is no reset page yet. Ask Claude to help you reset it, or delete the `data` folder to start fresh (this erases your documents and history).
- Your API key lives only in `.env.local` on your Mac. Never paste it into the chat or share that file.

## If something goes wrong

| What you see | What to do |
|---|---|
| “Node.js is not installed yet” | Do Step 1, then double-click Start NEXORA again. |
| “AI key missing” | Do Step 3. Make sure you restarted NEXORA after saving. |
| “The AI provider rejected the API key” | The key was copied wrong or revoked. Create a new key and paste it again. |
| “rate-limiting … out of credit” | Add credit at platform.openai.com → Billing. |
| “Port 3000 is in use” | NEXORA is already running in another Terminal window. Use that one, or close it first. |
| Install errors mentioning `better-sqlite3` or `gyp` | In Terminal run `xcode-select --install`, accept, wait for it to finish, then start NEXORA again. |
| A PDF says “No readable text was found” | It's a scanned image. Text recognition (OCR) isn't in this version yet. |
