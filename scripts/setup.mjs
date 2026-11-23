// Creates .env.local from .env.example (if it does not exist yet) and the local data folders.
import fs from "node:fs";
const major = Number(process.versions.node.split(".")[0]);
if (major < 20) {
  console.error(`\n✗ NEXORA needs Node.js 20 or newer. You have ${process.version}. Install the LTS version from https://nodejs.org\n`);
  process.exit(1);
}
if (!fs.existsSync(".env.local")) {
  fs.copyFileSync(".env.example", ".env.local");
  console.log("✓ Created .env.local — open it and paste your OpenAI API key after OPENAI_API_KEY=");
} else {
  const env = fs.readFileSync(".env.local", "utf8");
  const hasKey = /^OPENAI_API_KEY=\s*\S+/m.test(env);
  console.log(hasKey ? "✓ .env.local found with an API key." : "! .env.local found, but OPENAI_API_KEY is empty. AI features stay off until you add it.");
}
fs.mkdirSync("data", { recursive: true });
fs.mkdirSync("uploads", { recursive: true });
console.log("✓ Setup complete. Start NEXORA with: npm run dev");
