import { Router } from "express";
import { z } from "zod";
import { body } from "../../middleware/validate.js";
import type { AppDeps } from "../../deps.js";
import { claimUnit, recordScan, registerClaim, verifyClaim } from "./service.js";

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
      risk: deps.risk,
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
      otp: deps.otp,
    });
    res.status(201).json({ claim: result });
  });

  const claimCtx = () => ({ pepper: deps.env.HASH_PEPPER, masterKey: deps.env.MASTER_ENCRYPTION_KEY, otp: deps.otp });

  /**
   * The claimer adds a phone after claiming (or asks for a new code), to activate
   * warranty and collect points. With verification on, this texts a code.
   */
  r.post("/claims/register", async (req, res) => {
    const input = body(req, claimInput.extend({ phone: z.string().min(1).max(25) }));
    res.json(await registerClaim(input.code, input, claimCtx()));
  });

  /** Finishes registration with the code texted to the shopper. */
  r.post("/claims/verify", async (req, res) => {
    const input = body(
      req,
      z.object({
        code: z.string().min(1).max(200),
        deviceId,
        challengeId: z.string().min(1).max(40),
        otp: z.string().regex(/^\s*\d{6}\s*$/, "enter the 6-digit code"),
      }),
    );
    res.json(await verifyClaim(input.code, { ...input, otp: input.otp.trim() }, claimCtx()));
  });

  return r;
}
