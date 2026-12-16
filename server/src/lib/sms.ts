import type { Env } from "../config/env.js";

/**
 * Sends one-time codes to shoppers. Providers are swappable so the app runs
 * locally with no SMS account (console) and in production with MSG91 or Twilio.
 */
export interface OtpSender {
  name: string;
  /** True only for the console sender: the API may hand the code to the dev UI. */
  revealsCode: boolean;
  send(to: string, code: string, brandName: string): Promise<void>;
}

export class SmsError extends Error {}

export function otpMessage(code: string, brandName: string): string {
  return `${code} is your ${brandName} code to activate your rewards. It expires in 10 minutes. Don't share it with anyone.`;
}

const consoleSender: OtpSender = {
  name: "console",
  revealsCode: true,
  async send(to, code, brandName) {
    console.log(`[sms:console] to ${to.slice(0, -4).replace(/\d/g, "•")}${to.slice(-4)}: ${otpMessage(code, brandName)}`);
  },
};

async function check(res: Response, provider: string) {
  if (res.ok) return;
  const text = (await res.text().catch(() => "")).slice(0, 300);
  throw new SmsError(`${provider} returned ${res.status}: ${text}`);
}

/** MSG91 OTP API. The template (approved on DLT in India) must contain the ##OTP## variable. */
function msg91Sender(authKey: string, templateId: string): OtpSender {
  return {
    name: "msg91",
    revealsCode: false,
    async send(to, code) {
      const url = new URL("https://control.msg91.com/api/v5/otp");
      url.searchParams.set("template_id", templateId);
      url.searchParams.set("mobile", to.replace(/^\+/, ""));
      url.searchParams.set("otp", code);
      url.searchParams.set("otp_expiry", "10");
      const res = await fetch(url, { method: "POST", headers: { authkey: authKey, "content-type": "application/json" }, body: "{}" });
      await check(res, "MSG91");
      const body = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
      if (body.type && body.type !== "success") throw new SmsError(`MSG91: ${body.message ?? body.type}`);
    },
  };
}

function twilioSender(sid: string, token: string, from: string): OtpSender {
  return {
    name: "twilio",
    revealsCode: false,
    async send(to, code, brandName) {
      const form = new URLSearchParams({ To: to, Body: otpMessage(code, brandName) });
      form.set(from.startsWith("MG") ? "MessagingServiceSid" : "From", from);
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: "POST",
        headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` },
        body: form,
      });
      await check(res, "Twilio");
    },
  };
}

/** null means verification is off: numbers are trusted as typed. */
export function makeOtpSender(env: Env): OtpSender | null {
  switch (env.SMS_PROVIDER) {
    case "off":
      return null;
    case "msg91":
      return msg91Sender(env.MSG91_AUTH_KEY!, env.MSG91_TEMPLATE_ID!);
    case "twilio":
      return twilioSender(env.TWILIO_ACCOUNT_SID!, env.TWILIO_AUTH_TOKEN!, env.TWILIO_FROM!);
    default:
      return consoleSender;
  }
}
