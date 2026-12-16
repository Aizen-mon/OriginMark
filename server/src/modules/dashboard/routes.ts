import { Router } from "express";
import { z } from "zod";
import { Alert, Batch, Claim, Product, ScanEvent, Unit } from "../../db/models.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { query } from "../../middleware/validate.js";

const rangeQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });
const WARNING_RESULTS: ("already_claimed" | "suspicious" | "invalid_signature" | "revoked_key")[] = [
  "already_claimed",
  "suspicious",
  "invalid_signature",
  "revoked_key",
];

export function dashboardRoutes(): Router {
  const r = Router({ mergeParams: true });

  r.get("/", requireMembership(), async (req, res) => {
    const { days } = query(req, rangeQuery);
    const scope = brandScope(req);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const inRange = { ...scope, at: { $gte: since } };

    const [products, scansAllTime, units, batches, scans, warnings, claims, openAlerts, byCity, byDay, hotspots] = await Promise.all([
      Product.countDocuments(scope),
      ScanEvent.countDocuments(scope),
      Unit.countDocuments(scope),
      Batch.countDocuments(scope),
      ScanEvent.countDocuments(inRange),
      ScanEvent.countDocuments({ ...inRange, result: { $in: WARNING_RESULTS } }),
      Claim.countDocuments({ ...scope, createdAt: { $gte: since } }),
      Alert.countDocuments({ ...scope, status: "open" }),
      ScanEvent.aggregate<{ _id: { city: string | null; country: string | null }; scans: number; warnings: number }>([
        { $match: inRange },
        {
          $group: {
            _id: { city: "$city", country: "$country" },
            scans: { $sum: 1 },
            warnings: { $sum: { $cond: [{ $in: ["$result", WARNING_RESULTS] }, 1, 0] } },
          },
        },
        { $sort: { scans: -1 } },
        { $limit: 15 },
      ]),
      ScanEvent.aggregate<{ _id: string; scans: number; warnings: number }>([
        { $match: inRange },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$at" } },
            scans: { $sum: 1 },
            warnings: { $sum: { $cond: [{ $in: ["$result", WARNING_RESULTS] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      // Hotspots: scans grouped on a ~10 km grid, with the share that looked suspicious.
      ScanEvent.aggregate<{ _id: { lat: number; lng: number }; scans: number; warnings: number; city: string | null }>([
        { $match: { ...inRange, lat: { $ne: null }, lng: { $ne: null } } },
        {
          $group: {
            _id: { lat: { $round: ["$lat", 1] }, lng: { $round: ["$lng", 1] } },
            scans: { $sum: 1 },
            warnings: { $sum: { $cond: [{ $in: ["$result", WARNING_RESULTS] }, 1, 0] } },
            city: { $first: "$city" },
          },
        },
        { $sort: { scans: -1 } },
        { $limit: 500 },
      ]),
    ]);

    res.json({
      range: { days, since },
      totals: { products, scansAllTime, units, batches, scans, warnings, claims, openAlerts },
      byCity: byCity.map((c) => ({
        city: c._id.city ?? "Unknown",
        country: c._id.country ?? null,
        scans: c.scans,
        warnings: c.warnings,
      })),
      byDay: byDay.map((d) => ({ date: d._id, scans: d.scans, warnings: d.warnings })),
      hotspots: hotspots.map((h) => ({ lat: h._id.lat, lng: h._id.lng, scans: h.scans, warnings: h.warnings, city: h.city })),
    });
  });

  return r;
}
