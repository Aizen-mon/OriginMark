import type { Env } from "../config/env.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends transactional email. console logs it (local); resend sends it. */
export interface Mailer {
  name: string;
  send(msg: EmailMessage): Promise<void>;
}

const consoleMailer: Mailer = {
  name: "console",
  async send(msg) {
    console.log(`[email:console] to ${msg.to}\n  subject: ${msg.subject}\n  ${msg.text.replace(/\n/g, "\n  ")}`);
  },
};

function resendMailer(apiKey: string, from: string): Mailer {
  return {
    name: "resend",
    async send(msg) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
      });
      if (!res.ok) throw new Error(`Resend returned ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
    },
  };
}

export function makeMailer(env: Env): Mailer {
  return env.EMAIL_PROVIDER === "resend" ? resendMailer(env.RESEND_API_KEY!, env.EMAIL_FROM!) : consoleMailer;
}

/** Escapes text for the HTML part of an email. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
