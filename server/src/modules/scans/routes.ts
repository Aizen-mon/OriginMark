import { Router } from "express";
import { z } from "zod";
import { body } from "../../middleware/validate.js";
import type { AppDeps } from "../../deps.js";
import { claimUnit, recordScan, registerClaim } from "./service.js";

const deviceId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "invalid device id");
const clientCoords = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .optional();

const scanInput = z.object({ code: z.string().min(1).max(200), deviceId: deviceId.optional(), coords: clientCoords });
const claimInput = z.object({
  code: z.string().min(1).max(200),
  deviceId,
  phone: z.string().max(25).optional(),
  consent: z.boolean().optional(),
});

/** Public endpoints used by the no-login scan page. */
export function scanRoutes(deps: AppDeps): Router {
  const r = Router();

  r.post("/scans", async (req, res) => {
    const input = body(req, scanInput);
    const geo = deps.geo(req);
    // Browser location (only sent if the shopper allowed it) fills gaps in CDN data,
    // rounded to about 1 km so we never store a precise position.
    if (input.coords && geo.lat === undefined) {
      geo.lat = Math.round(input.coords.lat * 100) / 100;
      geo.lng = Math.round(input.coords.lng * 100) / 100;
    }
    const result = await recordScan(input.code, {
      deviceId: input.deviceId,
      ip: req.ip,
      geo,
      pepper: deps.env.HASH_PEPPER,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });

  r.post("/claims", async (req, res) => {
    const input = body(req, claimInput);
    const result = await claimUnit(input.code, input, {
      geo: deps.geo(req),
      pepper: deps.env.HASH_PEPPER,
      masterKey: deps.env.MASTER_ENCRYPTION_KEY,
    });
    res.status(201).json({ claim: result });
  });

  /** The claimer adds a phone after claiming, to activate warranty and collect points. */
  r.post("/claims/register", async (req, res) => {
    const input = body(req, claimInput.extend({ phone: z.string().min(1).max(25) }));
    const result = await registerClaim(input.code, input, {
      pepper: deps.env.HASH_PEPPER,
      masterKey: deps.env.MASTER_ENCRYPTION_KEY,
    });
    res.json(result);
  });

  return r;
}
