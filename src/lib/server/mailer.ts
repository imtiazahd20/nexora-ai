import "server-only";
import nodemailer from "nodemailer";
import { config } from "@/lib/server/config";

/** Email is optional: when SMTP_* is not set, NEXORA still works and shows the invite link to copy instead. */
export function mailConfigured() {
  const m = config.mail;
  return Boolean(m.host && m.user && m.pass);
}

const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

export function inviteEmail(args: { name: string; inviterName: string; workspaceName: string; role: string; link: string; needsPassword: boolean; email: string }) {
  const { name, inviterName, workspaceName, role, link, needsPassword, email } = args;
  const cta = needsPassword ? "Accept invitation and set your password" : "Open NEXORA AI";
  const intro = `${inviterName} added you to the “${workspaceName}” workspace on NEXORA AI as ${role === "admin" ? "an admin" : role === "editor" ? "an editor" : "a viewer"}.`;
  const next = needsPassword
    ? "Click the button to choose your password. The link works for 7 days and only once."
    : `Sign in with your email (${email}) and the password your admin shared with you.`;
  const text = `Hi ${name},\n\n${intro}\n\n${next}\n${link}\n\n— NEXORA AI · Your Company Brain`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#1b1b1f">
<h2 style="margin:0 0 12px">Welcome to NEXORA AI</h2>
<p>Hi ${esc(name)},</p><p>${esc(intro)}</p><p>${esc(next)}</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#ffd23f;color:#1b1b1f;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold;border:2px solid #1b1b1f">${esc(cta)}</a></p>
<p style="font-size:12px;color:#666">If the button does not work, copy this link into your browser:<br>${esc(link)}</p>
<p style="font-size:12px;color:#666">Did not expect this? You can ignore the email.<br>NEXORA AI · Your Company Brain</p></div>`;
  return { subject: `${inviterName} invited you to ${workspaceName} on NEXORA AI`, text, html };
}

export async function sendMail(to: string, mail: { subject: string; text: string; html: string }) {
  const m = config.mail;
  const transport = nodemailer.createTransport({ host: m.host, port: m.port, secure: m.port === 465, auth: { user: m.user, pass: m.pass }, connectionTimeout: 10_000, socketTimeout: 15_000 });
  await transport.sendMail({ from: m.from || `NEXORA AI <${m.user}>`, to, ...mail });
}
