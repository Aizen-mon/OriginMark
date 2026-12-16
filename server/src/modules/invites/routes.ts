import { randomBytes } from "node:crypto";
import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Brand, Invite, Membership } from "../../db/models.js";
import { appBaseUrl } from "../../config/env.js";
import { badRequest, conflict, HttpError, notFound } from "../../lib/errors.js";
import { keyedHash } from "../../lib/crypto.js";
import { escapeHtml } from "../../lib/email.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { body } from "../../middleware/validate.js";
import type { AppDeps } from "../../deps.js";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PENDING = 50;

const createInvite = z.object({
  email: z.email().max(254).transform((e) => e.trim().toLowerCase()),
  role: z.enum(["admin", "viewer"]),
});
const tokenParam = z.string().regex(/^[A-Za-z0-9_-]{32}$/);

function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

function inviteView(i: { _id: unknown; email: string; role: string; expiresAt: Date; createdAt?: Date; emailedAt?: Date | null }) {
  return { id: String(i._id), email: i.email, role: i.role, expiresAt: i.expiresAt, invitedAt: i.createdAt, emailed: !!i.emailedAt };
}

const pending = () => ({ acceptedAt: { $exists: false }, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } });

/** Owners invite teammates by email; the invitee accepts by opening the link while signed in. */
export function inviteRoutes(deps: AppDeps): Router {
  const r = Router();
  const hashToken = (t: string) => keyedHash(`inv:${t}`, deps.env.HASH_PEPPER);

  r.get("/brands/:brandId/invites", requireMembership("owner"), async (req, res) => {
    const invites = await Invite.find({ ...brandScope(req), ...pending() }).sort({ createdAt: -1 }).lean();
    res.json({ invites: invites.map(inviteView) });
  });

  r.post("/brands/:brandId/invites", requireMembership("owner"), async (req, res) => {
    const input = body(req, createInvite);
    const scope = brandScope(req);
    if ((await Invite.countDocuments({ ...scope, ...pending() })) >= MAX_PENDING) {
      throw badRequest(`You can have at most ${MAX_PENDING} pending invites. Revoke some first.`);
    }
    // A new invite to the same address replaces the old link.
    await Invite.updateMany({ ...scope, email: input.email, ...pending() }, { $set: { revokedAt: new Date() } });

    const token = randomBytes(24).toString("base64url");
    const invite = await Invite.create({
      ...scope,
      email: input.email,
      role: input.role,
      tokenHash: hashToken(token),
      invitedBy: req.userId,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    });
    const link = `${appBaseUrl(deps.env)}/app/invite/${token}`;
    const brandName = req.brand!.name;
    const role = input.role === "admin" ? "an admin" : "a viewer";
    let emailed = false;
    try {
      await deps.mailer.send({
        to: input.email,
        subject: `You're invited to ${brandName} on ${deps.env.APP_NAME}`,
        text: `You've been invited to join ${brandName} on ${deps.env.APP_NAME} as ${role}.\n\nAccept the invite: ${link}\n\nSign in or create an account with this email address (${input.email}). The link expires in 7 days.`,
        html: `<p>You've been invited to join <strong>${escapeHtml(brandName)}</strong> on ${escapeHtml(deps.env.APP_NAME)} as ${role}.</p><p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#047857;color:#fff;border-radius:8px;text-decoration:none">Accept invite</a></p><p style="color:#64748b;font-size:13px">Sign in or create an account with ${escapeHtml(input.email)}. The link expires in 7 days.</p>`,
      });
      emailed = true;
      await Invite.updateOne({ _id: invite._id }, { $set: { emailedAt: new Date() } });
    } catch (err) {
      console.error("Invite email failed:", err instanceof Error ? err.message : err);
    }
    // The owner gets the link too, so they can share it themselves if email fails.
    res.status(201).json({ invite: { ...inviteView(invite.toObject()), emailed }, link });
  });

  r.delete("/brands/:brandId/invites/:inviteId", requireMembership("owner"), async (req, res) => {
    const id = String(req.params.inviteId);
    if (!Types.ObjectId.isValid(id)) throw notFound("Invite");
    const result = await Invite.updateOne({ ...brandScope(req), _id: id, ...pending() }, { $set: { revokedAt: new Date() } });
    if (result.modifiedCount === 0) throw notFound("Invite");
    res.json({ ok: true });
  });

  async function loadInvite(rawToken: string) {
    const token = tokenParam.safeParse(rawToken);
    if (!token.success) throw notFound("Invite");
    const invite = await Invite.findOne({ tokenHash: hashToken(token.data) }).lean();
    if (!invite || invite.revokedAt) throw new HttpError(404, "This invite link is no longer valid. Ask for a new one.", "invite_invalid");
    const brand = await Brand.findById(invite.brandId).lean();
    if (!brand) throw new HttpError(404, "This workspace no longer exists.", "invite_invalid");
    return { invite, brand };
  }

  /** What the invite page shows before accepting. */
  r.get("/invites/:token", async (req, res) => {
    const { invite, brand } = await loadInvite(String(req.params.token));
    res.json({
      invite: {
        brandName: brand.name,
        role: invite.role,
        email: maskEmail(invite.email),
        expired: invite.expiresAt.getTime() < Date.now(),
        accepted: !!invite.acceptedAt,
      },
    });
  });

  r.post("/invites/:token/accept", async (req, res) => {
    const { invite, brand } = await loadInvite(String(req.params.token));
    const already = await Membership.findOne({ brandId: brand._id, userId: req.userId }).lean();
    if (already) return res.json({ brand: { id: String(brand._id), name: brand.name }, alreadyMember: true });
    if (invite.acceptedAt) throw conflict("This invite was already used. Ask for a new one.");
    if (invite.expiresAt.getTime() < Date.now()) throw badRequest("This invite has expired. Ask for a new one.");

    const emails = await deps.auth.getVerifiedEmails(req.userId!);
    if (!emails.includes(invite.email)) {
      throw new HttpError(
        403,
        `This invite was sent to ${maskEmail(invite.email)}. Sign in with that email address (or add and verify it on your account) to accept.`,
        "invite_email_mismatch",
      );
    }
    const used = await Invite.findOneAndUpdate(
      { _id: invite._id, acceptedAt: { $exists: false } },
      { $set: { acceptedAt: new Date(), acceptedBy: req.userId } },
    ).lean();
    if (!used) throw conflict("This invite was already used. Ask for a new one.");
    await Membership.updateOne(
      { brandId: brand._id, userId: req.userId },
      { $setOnInsert: { brandId: brand._id, userId: req.userId, role: invite.role } },
      { upsert: true },
    );
    res.status(201).json({ brand: { id: String(brand._id), name: brand.name }, alreadyMember: false });
  });

  return r;
}
