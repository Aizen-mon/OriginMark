import { Router } from "express";
import { z } from "zod";
import { Alert, Brand, Membership, SigningKey } from "../../db/models.js";
import { conflict, notFound, badRequest } from "../../lib/errors.js";
import { cleanText, slugify } from "../../lib/text.js";
import { randomId } from "../../lib/crypto.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { body } from "../../middleware/validate.js";
import { getOrCreateSigningKey } from "../codes/codes.js";
import type { AppDeps } from "../../deps.js";

const createBrand = z.object({ name: z.string().min(2).max(120).transform(cleanText) });
const updateSettings = z.object({
  name: z.string().min(2).max(120).transform(cleanText).optional(),
  phoneCapture: z.boolean().optional(),
  cityAlertThreshold: z.number().int().min(2).max(20).optional(),
  supportEmail: z.union([z.literal(""), z.email().max(200)]).optional(),
  supportPhone: z
    .string()
    .trim()
    .max(20)
    .regex(/^(\+?[0-9][0-9 ()-]{6,18})?$/, "enter a phone number like +91 98765 43210")
    .optional(),
});
const addMember = z.object({
  userId: z.string().regex(/^user_[A-Za-z0-9]{10,64}$/, "must be a Clerk user id"),
  role: z.enum(["admin", "viewer"]),
});

function publicBrand(b: { _id: unknown; name: string; slug: string; settings?: unknown; createdAt?: Date }) {
  return { id: String(b._id), name: b.name, slug: b.slug, settings: b.settings, createdAt: b.createdAt };
}

export function brandRoutes(deps: AppDeps): Router {
  const r = Router();

  r.get("/me/brands", async (req, res) => {
    const memberships = await Membership.find({ userId: req.userId }).lean();
    const brands = await Brand.find({ _id: { $in: memberships.map((m) => m.brandId) } }).lean();
    const roleById = new Map(memberships.map((m) => [String(m.brandId), m.role]));
    res.json({ brands: brands.map((b) => ({ ...publicBrand(b), role: roleById.get(String(b._id)) })) });
  });

  r.post("/brands", async (req, res) => {
    const { name } = body(req, createBrand);
    const owned = await Membership.countDocuments({ userId: req.userId, role: "owner" });
    if (owned >= 10) throw badRequest("You can own at most 10 workspaces");
    let slug = slugify(name) || "brand";
    if (await Brand.exists({ slug })) slug = `${slug}-${randomId(3).toLowerCase()}`;
    const brand = await Brand.create({ name, slug, createdBy: req.userId });
    await Membership.create({ brandId: brand._id, userId: req.userId, role: "owner" });
    await getOrCreateSigningKey(brand._id, deps.env.MASTER_ENCRYPTION_KEY);
    res.status(201).json({ brand: { ...publicBrand(brand.toObject()), role: "owner" } });
  });

  r.get("/brands/:brandId", requireMembership(), async (req, res) => {
    const openAlerts = await Alert.countDocuments({ ...brandScope(req), status: "open" });
    res.json({ brand: { ...publicBrand(req.brand!), role: req.role, openAlerts } });
  });

  r.patch("/brands/:brandId", requireMembership("admin"), async (req, res) => {
    const input = body(req, updateSettings);
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) set.name = input.name;
    if (input.phoneCapture !== undefined) set["settings.phoneCapture"] = input.phoneCapture;
    if (input.cityAlertThreshold !== undefined) set["settings.cityAlertThreshold"] = input.cityAlertThreshold;
    if (input.supportEmail !== undefined) set["settings.supportEmail"] = input.supportEmail;
    if (input.supportPhone !== undefined) set["settings.supportPhone"] = input.supportPhone;
    const brand = await Brand.findOneAndUpdate({ _id: req.brand!._id }, { $set: set }, { returnDocument: "after" }).lean();
    res.json({ brand: { ...publicBrand(brand!), role: req.role } });
  });

  /** Public key so anyone can verify a code offline. */
  r.get("/brands/:brandId/keys", requireMembership(), async (req, res) => {
    const keys = await SigningKey.find(brandScope(req)).lean();
    res.json({ keys: keys.map((k) => ({ kid: k.kid, publicKeyPem: k.publicKeyPem, active: k.active })) });
  });

  r.get("/brands/:brandId/members", requireMembership(), async (req, res) => {
    const members = await Membership.find(brandScope(req)).lean();
    res.json({ members: members.map((m) => ({ userId: m.userId, role: m.role, addedAt: m.createdAt })) });
  });

  r.post("/brands/:brandId/members", requireMembership("owner"), async (req, res) => {
    const input = body(req, addMember);
    if (await Membership.exists({ ...brandScope(req), userId: input.userId })) throw conflict("Already a member");
    await Membership.create({ ...brandScope(req), userId: input.userId, role: input.role });
    res.status(201).json({ ok: true });
  });

  r.delete("/brands/:brandId/members/:userId", requireMembership("owner"), async (req, res) => {
    const target = String(req.params.userId);
    if (target === req.userId) throw badRequest("Owners can't remove themselves");
    const result = await Membership.deleteOne({ ...brandScope(req), userId: target, role: { $ne: "owner" } });
    if (result.deletedCount === 0) throw notFound("Member");
    res.json({ ok: true });
  });

  return r;
}
