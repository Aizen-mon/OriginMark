import type { Env } from "../config/env.js";

/**
 * Sends follow-up messages (thank-yous, reorder nudges, warranty reminders) to
 * shoppers who agreed to be contacted. Swappable like the OTP sender: console
 * logs messages locally, Twilio sends SMS and WhatsApp, Meta sends WhatsApp
 * through the Cloud API.
 */
export type Channel = "sms" | "whatsapp";

export interface OutboundMessage {
  to: string;
  channel: Channel;
  /** The full text, used for SMS and for providers that accept free text. */
  text: string;
  /**
   * WhatsApp business-initiated messages must use a template approved by Meta.
   * Variables fill {{1}}, {{2}}… in this order: product, brand, points, link, opt-out link.
   */
  template?: { name?: string; contentSid?: string; language?: string; variables: string[] };
}

export interface Messenger {
  name: string;
  channels: Channel[];
  send(msg: OutboundMessage): Promise<{ id?: string }>;
}

export class MessagingError extends Error {}

const mask = (to: string) => `${to.slice(0, -4).replace(/\d/g, "•")}${to.slice(-4)}`;

/** Local development: prints the message instead of sending it. */
export function consoleMessenger(log: (line: string) => void = console.log): Messenger {
  return {
    name: "console",
    channels: ["sms", "whatsapp"],
    async send(msg) {
      const via = msg.channel === "whatsapp" && msg.template?.name ? ` (template ${msg.template.name})` : "";
      log(`[${msg.channel}:console] to ${mask(msg.to)}${via}: ${msg.text}`);
      return { id: `console-${Date.now().toString(36)}` };
    },
  };
}

async function fail(res: Response, provider: string): Promise<never> {
  const text = (await res.text().catch(() => "")).slice(0, 300);
  throw new MessagingError(`${provider} returned ${res.status}: ${text}`);
}

function twilioMessenger(sid: string, token: string, smsFrom: string | undefined, waFrom: string | undefined): Messenger {
  const channels: Channel[] = [...(smsFrom ? (["sms"] as const) : []), ...(waFrom ? (["whatsapp"] as const) : [])];
  return {
    name: "twilio",
    channels,
    async send(msg) {
      const form = new URLSearchParams();
      if (msg.channel === "whatsapp") {
        if (!waFrom) throw new MessagingError("WhatsApp isn't set up: add TWILIO_WHATSAPP_FROM");
        form.set("From", waFrom.startsWith("whatsapp:") ? waFrom : `whatsapp:${waFrom}`);
        form.set("To", `whatsapp:${msg.to}`);
        if (msg.template?.contentSid) {
          form.set("ContentSid", msg.template.contentSid);
          form.set("ContentVariables", JSON.stringify(Object.fromEntries(msg.template.variables.map((v, i) => [String(i + 1), v]))));
        } else {
          form.set("Body", msg.text);
        }
      } else {
        if (!smsFrom) throw new MessagingError("SMS isn't set up: add TWILIO_FROM");
        form.set(smsFrom.startsWith("MG") ? "MessagingServiceSid" : "From", smsFrom);
        form.set("To", msg.to);
        form.set("Body", msg.text);
      }
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: "POST",
        headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` },
        body: form,
      });
      if (!res.ok) await fail(res, "Twilio");
      const body = (await res.json().catch(() => ({}))) as { sid?: string };
      return { id: body.sid };
    },
  };
}

/** WhatsApp Cloud API (Meta). Only approved templates can start a conversation. */
function metaMessenger(token: string, phoneNumberId: string, version: string): Messenger {
  return {
    name: "meta",
    channels: ["whatsapp"],
    async send(msg) {
      if (msg.channel !== "whatsapp") throw new MessagingError("The Meta provider only sends WhatsApp");
      if (!msg.template?.name) throw new MessagingError("WhatsApp needs an approved template name on this follow-up");
      const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: msg.to.replace(/^\+/, ""),
          type: "template",
          template: {
            name: msg.template.name,
            language: { code: msg.template.language || "en" },
            components: [{ type: "body", parameters: msg.template.variables.map((text) => ({ type: "text", text })) }],
          },
        }),
      });
      if (!res.ok) await fail(res, "WhatsApp");
      const body = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[] };
      return { id: body.messages?.[0]?.id };
    },
  };
}

/** null means follow-ups are off. */
export function makeMessenger(env: Env): Messenger | null {
  switch (env.MESSAGING_PROVIDER) {
    case "off":
      return null;
    case "twilio":
      return twilioMessenger(env.TWILIO_ACCOUNT_SID!, env.TWILIO_AUTH_TOKEN!, env.TWILIO_FROM, env.TWILIO_WHATSAPP_FROM);
    case "meta":
      return metaMessenger(env.WHATSAPP_TOKEN!, env.WHATSAPP_PHONE_NUMBER_ID!, env.WHATSAPP_API_VERSION);
    default:
      return consoleMessenger();
  }
}
