import { Types } from "mongoose";
import { Brand, Claim, Customer, FollowUpRule, FollowUpSend, Product } from "../../db/models.js";
import { decrypt, keyedHash, safeEqual } from "../../lib/crypto.js";
import type { Channel, Messenger } from "../../lib/messaging.js";

const DAY = 86_400_000;
/** A follow-up stays due for a week after its day, so a quiet night or outage doesn't lose it. */
const DUE_WINDOW = 7 * DAY;
/** No customer gets more than one follow-up in this span, whatever the rules say. */
export const MIN_GAP = 2 * DAY;
const PER_RULE_LIMIT = 200;

export const PLACEHOLDERS = ["product", "brand", "points", "link", "warranty_until"] as const;
type Vars = Record<(typeof PLACEHOLDERS)[number], string>;

export function renderMessage(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k as keyof Vars] : m)).trim();
}

/** Stop links carry the customer id plus a keyed signature, so they can't be guessed or forged. */
export function optOutToken(customerId: string, pepper: string): string {
  return `${customerId}.${keyedHash(`optout:${customerId}`, pepper).slice(0, 22)}`;
}

export function readOptOutToken(token: string, pepper: string): string | null {
  const [id, sig] = token.split(".");
  if (!id || !sig || !Types.ObjectId.isValid(id)) return null;
  return safeEqual(optOutToken(id, pepper), token) ? id : null;
}

export function optOutUrl(base: string, customerId: string, pepper: string): string {
  return `${base.replace(/\/+$/, "")}/stop/${optOutToken(customerId, pepper)}`;
}

/** Whether `now` is between 9:00 and 20:00 in the given time zone. */
export function withinSendingHours(now: Date, timeZone: string): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now));
  return hour >= 9 && hour < 20;
}

type Rule = {
  _id: Types.ObjectId;
  brandId: Types.ObjectId;
  trigger: "after_claim" | "before_warranty_end" | string;
  days: number;
  channel: Channel | string;
  message: string;
  linkUrl?: string | null;
  productIds?: Types.ObjectId[];
  waTemplate?: { name?: string | null; contentSid?: string | null; language?: string | null } | null;
};

/** Claims a rule is due for at `now` (not yet checked against sends or opt-outs). */
export function dueFilter(rule: Rule, now: Date): Record<string, unknown> {
  const base: Record<string, unknown> = { brandId: rule.brandId, customerId: { $ne: null }, consentAt: { $ne: null } };
  if (rule.productIds?.length) base.productId = { $in: rule.productIds };
  if (rule.trigger === "after_claim") {
    const due = now.getTime() - rule.days * DAY;
    base.createdAt = { $lte: new Date(due), $gt: new Date(due - DUE_WINDOW) };
  } else {
    base["rewards.warrantyUntil"] = { $gt: now, $lte: new Date(now.getTime() + rule.days * DAY) };
  }
  return base;
}

export interface SendCtx {
  messenger: Messenger;
  pepper: string;
  masterKey: string;
  scanBaseUrl: string;
}

/** Builds the message for one customer and claim. */
async function compose(rule: Rule, claim: { productId: Types.ObjectId; rewards?: { warrantyUntil?: Date | null } | null }, customer: { _id: Types.ObjectId; points?: number | null }, ctx: SendCtx) {
  const [brand, product] = await Promise.all([
    Brand.findById(rule.brandId).select("name").lean(),
    Product.findOne({ _id: claim.productId, brandId: rule.brandId }).select("name").lean(),
  ]);
  const stop = optOutUrl(ctx.scanBaseUrl, String(customer._id), ctx.pepper);
  const vars: Vars = {
    product: product?.name ?? "your pack",
    brand: brand?.name ?? "",
    points: String(customer.points ?? 0),
    link: rule.linkUrl ?? "",
    warranty_until: claim.rewards?.warrantyUntil
      ? claim.rewards.warrantyUntil.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
      : "",
  };
  const text = `${renderMessage(rule.message, vars)}\nStop messages: ${stop}`;
  const tpl = rule.waTemplate;
  const template =
    rule.channel === "whatsapp" && (tpl?.name || tpl?.contentSid)
      ? { name: tpl.name || undefined, contentSid: tpl.contentSid || undefined, language: tpl.language || "en", variables: [vars.product, vars.brand, vars.points, vars.link, stop] }
      : undefined;
  return { text, template };
}

export interface RunResult {
  sent: number;
  failed: number;
  waiting: number;
  skippedReason?: "outside_sending_hours";
}

/**
 * Sends every follow-up that is due. Safe to run often and from several
 * servers: each rule and claim pair is written before sending, under a unique
 * index, so a message is never sent twice.
 */
export async function runFollowUps(ctx: SendCtx & { now?: Date; timeZone: string; brandId?: Types.ObjectId }): Promise<RunResult> {
  const now = ctx.now ?? new Date();
  const result: RunResult = { sent: 0, failed: 0, waiting: 0 };
  if (!withinSendingHours(now, ctx.timeZone)) return { ...result, skippedReason: "outside_sending_hours" };
  const rules = await FollowUpRule.find({ enabled: true, ...(ctx.brandId ? { brandId: ctx.brandId } : {}) }).lean<Rule[]>();
  const messagedThisRun = new Set<string>();

  for (const rule of rules) {
    if (!ctx.messenger.channels.includes(rule.channel as Channel)) continue;
    const claims = await Claim.find(dueFilter(rule, now)).sort({ createdAt: 1 }).limit(PER_RULE_LIMIT * 2).lean();
    if (!claims.length) continue;
    const done = new Set((await FollowUpSend.distinct("claimId", { ruleId: rule._id, claimId: { $in: claims.map((c) => c._id) } })).map(String));
    const pending = claims.filter((c) => !done.has(String(c._id))).slice(0, PER_RULE_LIMIT);
    const customers = await Customer.find({ _id: { $in: pending.map((c) => c.customerId) }, brandId: rule.brandId })
      .select("+phoneEnc")
      .lean();
    const byId = new Map(customers.map((c) => [String(c._id), c]));

    for (const claim of pending) {
      const customer = byId.get(String(claim.customerId));
      if (!customer || customer.optedOutAt) continue;
      const cid = String(customer._id);
      if (messagedThisRun.has(cid) || (customer.lastMessageAt && now.getTime() - customer.lastMessageAt.getTime() < MIN_GAP)) {
        result.waiting++;
        continue;
      }
      try {
        await FollowUpSend.create({
          brandId: rule.brandId,
          ruleId: rule._id,
          claimId: claim._id,
          customerId: customer._id,
          channel: rule.channel as Channel,
          status: "sending",
          phoneLast4: customer.phoneLast4,
        });
      } catch (err) {
        if ((err as { code?: number }).code === 11000) continue; // another run got it
        throw err;
      }
      messagedThisRun.add(cid);
      await Customer.updateOne({ _id: customer._id }, { $set: { lastMessageAt: now } });
      try {
        const msg = await compose(rule, claim, customer, ctx);
        const sent = await ctx.messenger.send({ to: decrypt(customer.phoneEnc, ctx.masterKey), channel: rule.channel as Channel, ...msg });
        await FollowUpSend.updateOne({ ruleId: rule._id, claimId: claim._id }, { $set: { status: "sent", providerId: sent.id } });
        result.sent++;
      } catch (err) {
        const error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
        await FollowUpSend.updateOne({ ruleId: rule._id, claimId: claim._id }, { $set: { status: "failed", error } });
        result.failed++;
      }
    }
  }
  return result;
}

/** Sends one rule's message to a teammate's own number, with sample values. */
export async function sendTest(rule: Rule, to: string, ctx: SendCtx) {
  const [brand, product] = await Promise.all([
    Brand.findById(rule.brandId).select("name").lean(),
    Product.findOne({ brandId: rule.brandId, ...(rule.productIds?.length ? { _id: rule.productIds[0] } : {}) }).select("name").lean(),
  ]);
  const vars: Vars = {
    product: product?.name ?? "Sample product",
    brand: brand?.name ?? "",
    points: "150",
    link: rule.linkUrl ?? "",
    warranty_until: new Date(Date.now() + 30 * DAY).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
  };
  const stop = `${ctx.scanBaseUrl.replace(/\/+$/, "")}/stop/test`;
  const tpl = rule.waTemplate;
  return ctx.messenger.send({
    to,
    channel: rule.channel as Channel,
    text: `[Test] ${renderMessage(rule.message, vars)}\nStop messages: ${stop}`,
    template:
      rule.channel === "whatsapp" && (tpl?.name || tpl?.contentSid)
        ? { name: tpl.name || undefined, contentSid: tpl.contentSid || undefined, language: tpl.language || "en", variables: [vars.product, vars.brand, vars.points, vars.link, stop] }
        : undefined,
  });
}

/** How many customers a rule could reach today: consented, not opted out. */
export async function reachableCustomers(brandId: Types.ObjectId): Promise<number> {
  return Customer.countDocuments({ brandId, optedOutAt: null });
}
