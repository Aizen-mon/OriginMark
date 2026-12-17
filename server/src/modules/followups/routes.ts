import { Router, type Request } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Customer, FollowUpRule, FollowUpSend, Product } from "../../db/models.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { body } from "../../middleware/validate.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import type { AppDeps } from "../../deps.js";
import { normalizePhone } from "../scans/service.js";
import { PLACEHOLDERS, readOptOutToken, reachableCustomers, runFollowUps, sendTest } from "./service.js";

const DAY = 86_400_000;
const objectId = z.string().refine((v) => Types.ObjectId.isValid(v), "invalid id");
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || /^https:\/\/[^\s]+$/.test(v), "Link: use a full https:// address");

const ruleInput = z.object({
  name: z.string().trim().min(1, "Name: give this follow-up a name").max(80),
  enabled: z.boolean().default(false),
  trigger: z.enum(["after_claim", "before_warranty_end"]),
  days: z.number().int().min(0).max(730),
  channel: z.enum(["sms", "whatsapp"]),
  message: z
    .string()
    .trim()
    .min(1, "Message: write the text to send")
    .max(480)
    .refine((m) => [...m.matchAll(/\{(\w+)\}/g)].every((x) => (PLACEHOLDERS as readonly string[]).includes(x[1]!)), {
      message: `Message: only these placeholders work: ${PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}`,
    }),
  linkUrl: httpsUrl.default(""),
  productIds: z.array(objectId).max(50).default([]),
  waTemplate: z
    .object({
      name: z.string().trim().max(120).regex(/^[a-z0-9_]*$/, "Template name: lowercase letters, numbers and _ only").default(""),
      contentSid: z.string().trim().max(64).regex(/^(HX[0-9a-fA-F]{32})?$/, "Content SID: starts with HX").default(""),
      language: z.string().trim().max(10).default("en"),
    })
    .default({ name: "", contentSid: "", language: "en" }),
});
type RuleInput = z.infer<typeof ruleInput>;

type RuleLean = RuleInput & { _id: Types.ObjectId; brandId: Types.ObjectId; createdAt?: Date; productIds: Types.ObjectId[] | string[] };

function serializeRule(r: RuleLean, stats?: { sent: number; failed: number }) {
  return {
    id: String(r._id),
    name: r.name,
    enabled: r.enabled,
    trigger: r.trigger,
    days: r.days,
    channel: r.channel,
    message: r.message,
    linkUrl: r.linkUrl ?? "",
    productIds: (r.productIds ?? []).map(String),
    waTemplate: { name: r.waTemplate?.name ?? "", contentSid: r.waTemplate?.contentSid ?? "", language: r.waTemplate?.language ?? "en" },
    sent: stats?.sent ?? 0,
    failed: stats?.failed ?? 0,
    createdAt: r.createdAt ?? null,
  };
}

/** Follow-up rules, their sends, and the stop link shoppers use to opt out. */
export function followUpRoutes(deps: AppDeps): Router {
  const r = Router({ mergeParams: true });
  const ctx = () => ({
    messenger: deps.messenger!,
    pepper: deps.env.HASH_PEPPER,
    masterKey: deps.env.MASTER_ENCRYPTION_KEY,
    scanBaseUrl: deps.env.PUBLIC_SCAN_BASE_URL,
  });

  /** Refuses to switch on a rule this server can't deliver. */
  function checkSendable(input: RuleInput) {
    if (!input.enabled) return;
    const m = deps.messenger;
    if (!m) throw badRequest("Follow-ups are switched off on this server. Save it paused for now.");
    if (!m.channels.includes(input.channel)) {
      throw badRequest(`This server can't send ${input.channel === "whatsapp" ? "WhatsApp" : "SMS"} yet. Pick the other channel or save it paused.`);
    }
    if (input.channel === "whatsapp" && m.name === "meta" && !input.waTemplate.name) {
      throw badRequest("WhatsApp template: add the name of a template Meta has approved");
    }
  }

  async function checkProducts(req: Request, ids: string[]) {
    if (!ids.length) return;
    const n = await Product.countDocuments({ ...brandScope(req), _id: { $in: ids } });
    if (n !== ids.length) throw badRequest("Products: one of them isn't in this workspace");
  }

  async function loadRule(req: Request) {
    const id = String(req.params.ruleId);
    if (!Types.ObjectId.isValid(id)) throw notFound("Follow-up");
    const rule = await FollowUpRule.findOne({ _id: id, ...brandScope(req) }).lean<RuleLean>();
    if (!rule) throw notFound("Follow-up");
    return rule;
  }

  r.get("/", requireMembership(), async (req, res) => {
    const scope = brandScope(req);
    const since = new Date(Date.now() - 30 * DAY);
    const [rules, stats, reachable, optedOut, recent, totals] = await Promise.all([
      FollowUpRule.find(scope).sort({ createdAt: 1 }).lean<RuleLean[]>(),
      FollowUpSend.aggregate<{ _id: Types.ObjectId; sent: number; failed: number }>([
        { $match: scope },
        {
          $group: {
            _id: "$ruleId",
            sent: { $sum: { $cond: [{ $eq: ["$status", "sent"] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
          },
        },
      ]),
      reachableCustomers(scope.brandId),
      Customer.countDocuments({ ...scope, optedOutAt: { $ne: null } }),
      FollowUpSend.find(scope).sort({ createdAt: -1 }).limit(50).lean(),
      FollowUpSend.aggregate<{ _id: string; n: number }>([
        { $match: { ...scope, createdAt: { $gte: since } } },
        { $group: { _id: "$status", n: { $sum: 1 } } },
      ]),
    ]);
    const byRule = new Map(stats.map((s) => [String(s._id), s]));
    const names = new Map(rules.map((x) => [String(x._id), x.name]));
    const total = (s: string) => totals.find((t) => t._id === s)?.n ?? 0;
    res.json({
      provider: deps.messenger ? { name: deps.messenger.name, channels: deps.messenger.channels } : null,
      timeZone: deps.env.FOLLOWUP_TIMEZONE,
      summary: { reachable, optedOut, sent30: total("sent"), failed30: total("failed") },
      rules: rules.map((x) => serializeRule(x, byRule.get(String(x._id)))),
      recent: recent.map((s) => ({
        id: String(s._id),
        ruleName: names.get(String(s.ruleId)) ?? "Deleted follow-up",
        channel: s.channel,
        status: s.status,
        error: s.error ?? null,
        phone: s.phoneLast4 ? `•••• ${s.phoneLast4}` : null,
        at: s.createdAt,
      })),
    });
  });

  r.post("/rules", requireMembership("admin"), async (req, res) => {
    const input = body(req, ruleInput);
    checkSendable(input);
    await checkProducts(req, input.productIds);
    if ((await FollowUpRule.countDocuments(brandScope(req))) >= 20) throw badRequest("A workspace can have up to 20 follow-ups");
    const rule = await FollowUpRule.create({ ...input, ...brandScope(req), createdBy: req.userId });
    res.status(201).json({ rule: serializeRule(rule.toObject() as unknown as RuleLean) });
  });

  r.put("/rules/:ruleId", requireMembership("admin"), async (req, res) => {
    const rule = await loadRule(req);
    const input = body(req, ruleInput);
    checkSendable(input);
    await checkProducts(req, input.productIds);
    const updated = await FollowUpRule.findOneAndUpdate({ _id: rule._id, ...brandScope(req) }, { $set: input }, { returnDocument: "after" }).lean<RuleLean>();
    res.json({ rule: serializeRule(updated!) });
  });

  r.delete("/rules/:ruleId", requireMembership("admin"), async (req, res) => {
    const rule = await loadRule(req);
    await FollowUpRule.deleteOne({ _id: rule._id, ...brandScope(req) });
    res.json({ ok: true });
  });

  r.post("/rules/:ruleId/test", requireMembership("admin"), async (req, res) => {
    const rule = await loadRule(req);
    const { phone } = body(req, z.object({ phone: z.string().min(1).max(25) }));
    if (!deps.messenger) throw badRequest("Follow-ups are switched off on this server");
    if (!deps.messenger.channels.includes(rule.channel)) throw badRequest(`This server can't send ${rule.channel === "whatsapp" ? "WhatsApp" : "SMS"} yet`);
    try {
      await sendTest(rule as never, normalizePhone(phone), ctx());
    } catch (err) {
      throw badRequest(`Couldn't send the test: ${err instanceof Error ? err.message : "provider error"}`);
    }
    res.json({ ok: true });
  });

  /** Sends whatever is due now for this workspace (the server also does this every 10 minutes). */
  r.post("/run", requireMembership("admin"), async (req, res) => {
    if (!deps.messenger) throw badRequest("Follow-ups are switched off on this server");
    res.json(await runFollowUps({ ...ctx(), timeZone: deps.env.FOLLOWUP_TIMEZONE, brandId: brandScope(req).brandId }));
  });

  return r;
}

/** Public: the stop link in every follow-up. */
export function optOutRoutes(deps: AppDeps): Router {
  const r = Router();
  r.post("/optout", async (req, res) => {
    const { token } = body(req, z.object({ token: z.string().min(1).max(80) }));
    const id = readOptOutToken(token, deps.env.HASH_PEPPER);
    if (!id) throw badRequest("This stop link isn't valid. Reply STOP to the message instead.");
    const customer = await Customer.findOneAndUpdate(
      { _id: id, optedOutAt: null },
      { $set: { optedOutAt: new Date() } },
      { returnDocument: "after" },
    ).lean();
    res.json({ ok: true, alreadyStopped: !customer });
  });
  return r;
}
