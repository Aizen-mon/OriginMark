import type { Types } from "mongoose";
import { ScanEvent } from "../../db/models.js";
import { haversineKm, inMarket, type RiskFeatures } from "./model.js";

const HOUR = 60 * 60 * 1000;

interface PastScan {
  at: Date;
  deviceHash?: string | null;
  lat?: number | null;
  lng?: number | null;
  city?: string | null;
  country?: string | null;
}

/** Builds the feature vector for a scan from the unit's history and recent traffic. */
export async function scanFeatures(input: {
  brandId: Types.ObjectId;
  unitId: Types.ObjectId;
  previous: PastScan[];
  cities: number;
  cityThreshold: number;
  claimedByOther: boolean;
  markets: string[];
  mfgDate?: Date | null;
  geo: { lat?: number; lng?: number; city?: string; region?: string; country?: string };
  deviceHash?: string;
  ipHash?: string;
  now: Date;
}): Promise<RiskFeatures> {
  const { previous, geo, now } = input;
  const last = previous[0];
  const since = (ms: number) => new Date(now.getTime() - ms);

  const recentDevices = new Set(previous.filter((p) => p.at >= since(24 * HOUR) && p.deviceHash).map((p) => p.deviceHash));
  if (input.deviceHash) recentDevices.add(input.deviceHash);

  const [sweptUnits, forged] = await Promise.all([
    input.deviceHash
      ? ScanEvent.distinct("unitId", { brandId: input.brandId, deviceHash: input.deviceHash, at: { $gte: since(10 * 60 * 1000), $lte: now } })
      : Promise.resolve([]),
    input.ipHash
      ? ScanEvent.countDocuments({ brandId: input.brandId, ipHash: input.ipHash, result: "invalid_signature", at: { $gte: since(24 * HOUR), $lte: now } })
      : Promise.resolve(0),
  ]);
  const units = new Set(sweptUnits.filter(Boolean).map(String));
  units.add(String(input.unitId));

  const hasCoords = (p?: { lat?: number | null; lng?: number | null }) => typeof p?.lat === "number" && typeof p?.lng === "number";
  const kmFromPrevious =
    last && hasCoords(last) && hasCoords(geo) ? Math.round(haversineKm({ lat: last.lat!, lng: last.lng! }, { lat: geo.lat!, lng: geo.lng! })) : null;

  return {
    priorScans: previous.length,
    priorDevices: new Set(previous.map((p) => p.deviceHash).filter(Boolean)).size,
    cities: input.cities,
    cityThreshold: input.cityThreshold,
    claimedByOther: input.claimedByOther,
    kmFromPrevious,
    hoursSincePrevious: last ? Math.round(((now.getTime() - last.at.getTime()) / HOUR) * 100) / 100 : null,
    devices24h: recentDevices.size,
    outsideMarket: invert(inMarket(input.markets, geo)),
    deviceUnits10m: units.size,
    ipForged24h: forged,
    daysSinceMfg: input.mfgDate ? Math.floor((now.getTime() - input.mfgDate.getTime()) / (24 * HOUR)) : null,
  };
}

const invert = (v: boolean | null) => (v === null ? null : !v);
