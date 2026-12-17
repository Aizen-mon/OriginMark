import type { Request } from "express";

export interface GeoInfo {
  city?: string;
  region?: string;
  country?: string;
  lat?: number;
  lng?: number;
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  if (!s) return undefined;
  try {
    return decodeURIComponent(s).slice(0, 80);
  } catch {
    return s.slice(0, 80);
  }
}

function num(v: string | undefined, min: number, max: number): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/**
 * Resolves approximate scan location from the geo headers that CDNs add.
 * Supports Cloudflare (with "Add visitor location headers" enabled), Vercel and
 * Google App Engine. Only trust these when the API sits behind that CDN.
 */
export function geoFromHeaders(req: Request): GeoInfo {
  return {
    city: header(req, "cf-ipcity") ?? header(req, "x-vercel-ip-city") ?? header(req, "x-appengine-city"),
    region: header(req, "cf-region") ?? header(req, "x-vercel-ip-country-region") ?? header(req, "x-appengine-region"),
    country: header(req, "cf-ipcountry") ?? header(req, "x-vercel-ip-country") ?? header(req, "x-appengine-country"),
    lat: num(header(req, "cf-iplatitude") ?? header(req, "x-vercel-ip-latitude"), -90, 90),
    lng: num(header(req, "cf-iplongitude") ?? header(req, "x-vercel-ip-longitude"), -180, 180),
  };
}

/**
 * Location passed on by the Cloudflare Pages proxy (functions/api). Only safe when
 * EDGE_PROXY_SECRET is set, so requests that skip the proxy are refused.
 */
export function geoFromEdge(req: Request): GeoInfo {
  return {
    city: header(req, "x-edge-city"),
    region: header(req, "x-edge-region"),
    country: header(req, "x-edge-country"),
    lat: num(header(req, "x-edge-lat"), -90, 90),
    lng: num(header(req, "x-edge-lng"), -180, 180),
  };
}

export type GeoResolver = (req: Request) => GeoInfo;

export function makeGeoResolver(provider: "headers" | "edge" | "none"): GeoResolver {
  if (provider === "headers") return geoFromHeaders;
  if (provider === "edge") return geoFromEdge;
  return () => ({});
}
