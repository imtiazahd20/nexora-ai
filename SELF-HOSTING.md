# Self-hosting NEXORA AI with Docker

You need Docker (Docker Desktop on Mac or Windows, or Docker Engine on Linux).

1. Copy the settings file: `cp .env.example .env`
2. Open `.env` and set at least:
   - `OPENAI_API_KEY`: your AI provider key. For Google Gemini, also set `OPENAI_BASE_URL` to Google's OpenAI-compatible address and `OPENAI_MODEL` to your Gemini model name.
   - `NEXORA_SETUP_CODE`: a long secret phrase. Only someone who knows it can create the first admin.
3. Start it: `docker compose up -d --build`
4. Open http://localhost:3000 and create the first admin account with your setup code.

Your data (database and uploaded files) is stored in a Docker volume called `nexora-data`, so it survives restarts and updates.

- Update to a new version: replace the project files, then run `docker compose up -d --build` again.
- Stop: `docker compose down` (add `-v` only if you want to delete all data).
- Back up: `docker run --rm -v nexora-ai_nexora-data:/data -v "$PWD":/backup busybox tar czf /backup/nexora-backup.tgz /data`
- Use Postgres instead of the built-in database: set `DATABASE_URL` in `.env`.

Before exposing it to the internet, put it behind HTTPS (for example Caddy or Nginx) and complete a security review. NEXORA is still a prototype.
