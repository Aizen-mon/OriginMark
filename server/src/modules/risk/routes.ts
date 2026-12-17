import { Router } from "express";
import { z } from "zod";
import { Alert, Batch, ScanEvent } from "../../db/models.js";
import { toCsv } from "../../lib/csv.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { query } from "../../middleware/validate.js";
import { FEATURE_NAMES } from "./model.js";

const DAY = 24 * 60 * 60 * 1000;
const SIGNAL_LABELS: Record<string, string> = {
  post_claim: "Scanned after someone claimed it",
  multi_city: "Same code in several cities",
  impossible_travel: "Impossible travel between scans",
  fast_travel: "Fast travel between scans",
  scan_burst: "Many phones in a day",
  outside_market: "Outside the batch's markets",
  device_sweep: "One phone scanning many packs",
  forged_nearby: "Forged codes on the same network",
};

export function riskRoutes(): Router {
  const r = Router({ mergeParams: true });

  /** Risk overview for the dashboard: levels, top reasons and the riskiest batches. */
  r.get("/summary", requireMembership(), async (req, res) => {
    const { days } = query(req, z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }));
    const match = { ...brandScope(req), at: { $gte: new Date(Date.now() - days * DAY) }, "risk.level": { $exists: true } };
    const [levels, signals, batches] = await Promise.all([
      ScanEvent.aggregate<{ _id: string; n: number }>([{ $match: match }, { $group: { _id: "$risk.level", n: { $sum: 1 } } }]),
      ScanEvent.aggregate<{ _id: string; n: number }>([
        { $match: { ...match, "risk.signals.0": { $exists: true } } },
        { $unwind: "$risk.signals" },
        { $group: { _id: "$risk.signals", n: { $sum: 1 } } },
        { $sort: { n: -1 } },
      ]),
      ScanEvent.aggregate<{ _id: unknown; scans: number; high: number; medium: number; avg: number }>([
        { $match: match },
        {
          $group: {
            _id: "$batchId",
            scans: { $sum: 1 },
            high: { $sum: { $cond: [{ $eq: ["$risk.level", "high"] }, 1, 0] } },
            medium: { $sum: { $cond: [{ $eq: ["$risk.level", "medium"] }, 1, 0] } },
            avg: { $avg: "$risk.score" },
          },
        },
        { $match: { $or: [{ high: { $gt: 0 } }, { medium: { $gt: 0 } }] } },
        { $sort: { high: -1, medium: -1, avg: -1 } },
        { $limit: 5 },
      ]),
    ]);
    const names = await Batch.find({ ...brandScope(req), _id: { $in: batches.map((b) => b._id) } }).select("batchNumber").lean();
    const num = new Map(names.map((b) => [String(b._id), b.batchNumber]));
    const count = (l: string) => levels.find((x) => x._id === l)?.n ?? 0;
    res.json({
      levels: { low: count("low"), medium: count("medium"), high: count("high") },
      signals: signals.map((s) => ({ id: s._id, label: SIGNAL_LABELS[s._id] ?? s._id, scans: s.n })),
      batches: batches.map((b) => ({
        batchId: String(b._id),
        batchNumber: num.get(String(b._id)) ?? "?",
        scans: b.scans,
        high: b.high,
        medium: b.medium,
        avgScore: Math.round(b.avg ?? 0),
      })),
    });
  });

  /**
   * Labelled feature rows for training a fraud model. The label comes from the
   * brand's verdict on the unit's alert: 1 confirmed fake, 0 false alarm, blank
   * unknown. Owner-only; contains no personal data.
   */
  r.get("/training.csv", requireMembership("owner"), async (req, res) => {
    const [events, verdicts] = await Promise.all([
      ScanEvent.find({ ...brandScope(req), features: { $exists: true } })
        .sort({ at: -1 })
        .limit(50_000)
        .select("at unitId batchId result risk features")
        .lean(),
      Alert.find({ ...brandScope(req), resolution: { $in: ["confirmed_fake", "false_alarm"] }, unitId: { $exists: true } })
        .select("unitId resolution")
        .lean(),
    ]);
    const label = new Map(verdicts.map((v) => [String(v.unitId), v.resolution === "confirmed_fake" ? "1" : "0"]));
    const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v));
    const rows = events.map((e) => {
      const f = (e.features ?? {}) as Record<string, unknown>;
      return [
        e.at.toISOString(),
        String(e.batchId ?? ""),
        String(e.unitId ?? ""),
        e.result,
        ...FEATURE_NAMES.map((n) => cell(f[n])),
        cell(e.risk?.score),
        (e.risk?.signals ?? []).join(" "),
        label.get(String(e.unitId)) ?? "",
      ];
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="risk-training.csv"');
    res.send(toCsv(["at", "batch_id", "unit_id", "result", ...FEATURE_NAMES, "rule_score", "signals", "label"], rows));
  });

  return r;
}
