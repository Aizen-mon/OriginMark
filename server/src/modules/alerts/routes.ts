import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Alert, Batch, Product, ScanEvent, Unit } from "../../db/models.js";
import { notFound } from "../../lib/errors.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { body, query } from "../../middleware/validate.js";

const listQuery = z.object({ status: z.enum(["open", "acknowledged", "all"]).default("open") });

export function alertRoutes(): Router {
  const r = Router({ mergeParams: true });

  r.get("/", requireMembership(), async (req, res) => {
    const { status } = query(req, listQuery);
    const filter = status === "all" ? brandScope(req) : { ...brandScope(req), status };
    const alerts = await Alert.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
    const [products, batches] = await Promise.all([
      Product.find({ ...brandScope(req), _id: { $in: alerts.map((a) => a.productId).filter(Boolean) } }).select("name").lean(),
      Batch.find({ ...brandScope(req), _id: { $in: alerts.map((a) => a.batchId).filter(Boolean) } }).select("batchNumber").lean(),
    ]);
    const pName = new Map(products.map((p) => [String(p._id), p.name]));
    const bNum = new Map(batches.map((b) => [String(b._id), b.batchNumber]));
    res.json({
      alerts: alerts.map((a) => ({
        id: String(a._id),
        type: a.type,
        status: a.status,
        message: a.message,
        cities: a.cities,
        productName: a.productId ? (pName.get(String(a.productId)) ?? null) : null,
        batchNumber: a.batchId ? (bNum.get(String(a.batchId)) ?? null) : null,
        unitId: a.unitId ? String(a.unitId) : null,
        riskScore: a.riskScore ?? 0,
        reasons: a.reasons ?? [],
        resolution: a.resolution ?? null,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      })),
    });
  });

  r.get("/:alertId/scans", requireMembership(), async (req, res) => {
    const id = String(req.params.alertId);
    if (!Types.ObjectId.isValid(id)) throw notFound("Alert");
    const alert = await Alert.findOne({ ...brandScope(req), _id: id }).lean();
    if (!alert) throw notFound("Alert");
    const unit = alert.unitId ? await Unit.findOne({ ...brandScope(req), _id: alert.unitId }).lean() : null;
    const scans = alert.unitId
      ? await ScanEvent.find({ ...brandScope(req), unitId: alert.unitId }).sort({ at: -1 }).limit(100).lean()
      : [];
    res.json({
      unit: unit ? { seq: unit.seq, serial: unit.serial, claimedAt: unit.claimedAt ?? null, claimCity: unit.claimCity ?? null } : null,
      scans: scans.map((s) => ({
        at: s.at,
        result: s.result,
        city: s.city ?? null,
        country: s.country ?? null,
        risk: s.risk?.score ?? null,
      })),
    });
  });

  r.patch("/:alertId", requireMembership("admin"), async (req, res) => {
    const id = String(req.params.alertId);
    if (!Types.ObjectId.isValid(id)) throw notFound("Alert");
    const input = body(
      req,
      z
        .object({
          status: z.enum(["open", "acknowledged"]).optional(),
          // The brand's verdict. Setting one also closes the alert.
          resolution: z.enum(["confirmed_fake", "false_alarm"]).nullable().optional(),
        })
        .refine((v) => v.status !== undefined || v.resolution !== undefined, "send a status or a resolution"),
    );
    const set: Record<string, unknown> = {};
    if (input.status) set.status = input.status;
    if (input.resolution !== undefined) {
      set.resolution = input.resolution;
      set.resolvedBy = input.resolution ? req.userId : null;
      set.resolvedAt = input.resolution ? new Date() : null;
      if (input.resolution && !input.status) set.status = "acknowledged";
    }
    const alert = await Alert.findOneAndUpdate({ ...brandScope(req), _id: id }, { $set: set }, { returnDocument: "after" }).lean();
    if (!alert) throw notFound("Alert");
    res.json({ ok: true, status: alert.status, resolution: alert.resolution ?? null });
  });

  return r;
}
