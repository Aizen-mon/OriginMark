/**
 * Fraud risk for a single scan.
 *
 * Features are plain numbers and flags computed from the unit's scan history, so
 * the same vector can feed these hand-written rules today and a trained model
 * later (see HttpRiskModel and the training export). Every rule explains itself,
 * so brands see why a scan looks risky, not just a number.
 */
export interface RiskFeatures {
  /** Scans of this unit before this one. */
  priorScans: number;
  /** Distinct phones that scanned this unit before. */
  priorDevices: number;
  /** Distinct cities including this scan. */
  cities: number;
  /** The brand's "alert after N cities" setting. */
  cityThreshold: number;
  /** Claimed by someone else before this scan. */
  claimedByOther: boolean;
  /** Distance to the previous scan of this unit (km), when both have coordinates. */
  kmFromPrevious: number | null;
  /** Hours since the previous scan of this unit. */
  hoursSincePrevious: number | null;
  /** Distinct phones that scanned this unit in the last 24 hours, including this one. */
  devices24h: number;
  /** Scan location is outside the batch's intended markets (null: no markets set or no location). */
  outsideMarket: boolean | null;
  /** Distinct units this phone scanned in the last 10 minutes, including this one. */
  deviceUnits10m: number;
  /** Forged-signature scans from this network (IP) in the last 24 hours. */
  ipForged24h: number;
  /** Days since manufacture (null if unknown). */
  daysSinceMfg: number | null;
}

export interface RiskSignal {
  id: string;
  /** 0..1 contribution before combining. */
  weight: number;
  reason: string;
}

export interface RiskAssessment {
  /** 0..100 */
  score: number;
  level: "low" | "medium" | "high";
  signals: RiskSignal[];
  model: string;
}

export interface RiskContext {
  /** For readable reasons, e.g. "Delhi, IN". */
  where?: string;
  previousWhere?: string;
  claimWhere?: string;
  markets?: string[];
}

export interface RiskModel {
  name: string;
  assess(features: RiskFeatures, ctx: RiskContext): Promise<RiskAssessment>;
}

export const levelFor = (score: number): RiskAssessment["level"] => (score >= 60 ? "high" : score >= 30 ? "medium" : "low");

/** Combine independent signals so two medium ones add up, but never past 100. */
export function combine(signals: RiskSignal[]): number {
  const keep = signals.reduce((p, s) => p * (1 - Math.min(Math.max(s.weight, 0), 0.99)), 1);
  return Math.round((1 - keep) * 100);
}

const km = (n: number) => `${Math.round(n).toLocaleString("en-US")} km`;
const duration = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} minutes` : `${h < 10 ? h.toFixed(1) : Math.round(h)} hours`);

export function ruleSignals(f: RiskFeatures, ctx: RiskContext = {}): RiskSignal[] {
  const s: RiskSignal[] = [];
  const at = ctx.where ? ` in ${ctx.where}` : "";

  if (f.claimedByOther) {
    s.push({
      id: "post_claim",
      weight: 0.7,
      reason: `Scanned on a different phone${at} after a customer claimed it${ctx.claimWhere ? ` in ${ctx.claimWhere}` : ""}.`,
    });
  }
  if (f.cities >= f.cityThreshold && f.cities >= 2) {
    s.push({
      id: "multi_city",
      weight: Math.min(0.35 + 0.1 * (f.cities - f.cityThreshold), 0.7),
      reason: `This code has now been scanned in ${f.cities} different cities.`,
    });
  }
  if (f.kmFromPrevious !== null && f.hoursSincePrevious !== null && f.kmFromPrevious >= 150) {
    const speed = f.kmFromPrevious / Math.max(f.hoursSincePrevious, 1 / 60);
    const trip = `${km(f.kmFromPrevious)} from the previous scan${ctx.previousWhere ? ` in ${ctx.previousWhere}` : ""}, ${duration(f.hoursSincePrevious)} later`;
    if (speed > 500) {
      s.push({ id: "impossible_travel", weight: 0.6, reason: `Impossible travel: ${trip}. No one can move a pack that fast, so there are likely two copies.` });
    } else if (speed > 120) {
      s.push({ id: "fast_travel", weight: 0.2, reason: `Fast travel: ${trip}.` });
    }
  }
  if (f.devices24h >= 3) {
    s.push({
      id: "scan_burst",
      weight: f.devices24h >= 5 ? 0.5 : 0.3,
      reason: `${f.devices24h} different phones scanned this code in the last 24 hours.`,
    });
  }
  if (f.outsideMarket) {
    s.push({
      id: "outside_market",
      weight: 0.3,
      reason: `Scanned${at}, outside the markets this batch was made for${ctx.markets?.length ? ` (${ctx.markets.join(", ")})` : ""}. It may be diverted stock.`,
    });
  }
  if (f.deviceUnits10m >= 15) {
    s.push({
      id: "device_sweep",
      weight: 0.25,
      reason: `This phone scanned ${f.deviceUnits10m} different packs in 10 minutes. That's normal for a shop checking stock, unusual for a shopper.`,
    });
  }
  if (f.ipForged24h >= 1) {
    s.push({
      id: "forged_nearby",
      weight: Math.min(0.2 + 0.1 * f.ipForged24h, 0.5),
      reason: `Forged codes were scanned from the same network in the last 24 hours (${f.ipForged24h}).`,
    });
  }
  return s;
}

export const rulesModel: RiskModel = {
  name: "rules-v1",
  async assess(features, ctx) {
    const signals = ruleSignals(features, ctx);
    const score = combine(signals);
    return { score, level: levelFor(score), signals, model: "rules-v1" };
  },
};

/**
 * Calls an external model (for example a gradient-boosted classifier trained on
 * the training export) with the feature vector. It must answer within the
 * timeout with {"score": 0..1}; otherwise the rules decide. Rule reasons are
 * always kept so alerts stay explainable.
 */
export function httpRiskModel(url: string, timeoutMs = 800): RiskModel {
  return {
    name: "http",
    async assess(features, ctx) {
      const rules = await rulesModel.assess(features, ctx);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ features }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return rules;
        const body = (await res.json()) as { score?: unknown; reasons?: unknown; model?: unknown };
        if (typeof body.score !== "number" || !(body.score >= 0 && body.score <= 1)) return rules;
        const score = Math.round(body.score * 100);
        const extra = Array.isArray(body.reasons)
          ? body.reasons.filter((r): r is string => typeof r === "string").slice(0, 3).map((reason, i) => ({ id: `model_${i}`, weight: 0, reason }))
          : [];
        return { score, level: levelFor(score), signals: [...rules.signals, ...extra], model: typeof body.model === "string" ? body.model.slice(0, 40) : "http" };
      } catch {
        return rules;
      }
    },
  };
}

/** Great-circle distance in km. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "IN", "Maharashtra", "IN-MH" style entries match country code, region or city. */
export function inMarket(markets: string[], geo: { country?: string; region?: string; city?: string }): boolean | null {
  if (!markets.length || (!geo.country && !geo.region && !geo.city)) return null;
  const have = [geo.country, geo.region, geo.city, geo.country && geo.region ? `${geo.country}-${geo.region}` : undefined]
    .filter((v): v is string => !!v)
    .map((v) => v.toLowerCase());
  return markets.some((m) => have.includes(m.trim().toLowerCase()));
}

export const FEATURE_NAMES: (keyof RiskFeatures)[] = [
  "priorScans",
  "priorDevices",
  "cities",
  "cityThreshold",
  "claimedByOther",
  "kmFromPrevious",
  "hoursSincePrevious",
  "devices24h",
  "outsideMarket",
  "deviceUnits10m",
  "ipForged24h",
  "daysSinceMfg",
];
