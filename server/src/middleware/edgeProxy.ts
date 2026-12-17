import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { NextFunction, Request, Response } from "express";

/** Header names shared with functions/api/[[path]].ts. */
export const EDGE_SECRET_HEADER = "x-edge-secret";
export const EDGE_CLIENT_IP_HEADER = "x-edge-client-ip";

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * For an API that sits behind the Cloudflare Pages proxy. Requests must carry the
 * shared secret, so nobody can call the API directly with made-up location or IP
 * headers. The visitor's IP comes from the proxy rather than X-Forwarded-For, so
 * rate limits and duplicate-scan checks see real visitors, not Cloudflare's servers.
 */
export function edgeProxy(secret: string) {
  const expected = digest(secret);
  return (req: Request, res: Response, next: NextFunction) => {
    const given = req.headers[EDGE_SECRET_HEADER];
    if (typeof given !== "string" || !timingSafeEqual(digest(given), expected)) {
      res.status(403).json({ error: { code: "direct_access", message: "Use the OriginMark website to reach this service" } });
      return;
    }
    const ip = req.headers[EDGE_CLIENT_IP_HEADER];
    if (typeof ip === "string" && isIP(ip)) {
      Object.defineProperty(req, "ip", { value: ip, configurable: true, enumerable: true });
    }
    next();
  };
}
