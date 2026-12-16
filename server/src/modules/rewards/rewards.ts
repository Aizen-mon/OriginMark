import { z } from "zod";
import { cleanText } from "../../lib/text.js";

export interface Reward {
  warrantyMonths: number;
  loyaltyPoints: number;
  certificateUrl: string;
  certificateLabel: string;
}

export const emptyReward: Reward = { warrantyMonths: 0, loyaltyPoints: 0, certificateUrl: "", certificateLabel: "" };

export const rewardInput = z.object({
  warrantyMonths: z.number().int().min(0).max(120).default(0),
  loyaltyPoints: z.number().int().min(0).max(100_000).default(0),
  certificateUrl: z.union([z.url({ protocol: /^https$/ }), z.literal("")]).default(""),
  certificateLabel: z.string().max(80).transform(cleanText).default(""),
});

export function normalizeReward(r: Partial<Reward> | null | undefined): Reward {
  return {
    warrantyMonths: r?.warrantyMonths ?? 0,
    loyaltyPoints: r?.loyaltyPoints ?? 0,
    certificateUrl: r?.certificateUrl ?? "",
    certificateLabel: r?.certificateLabel ?? "",
  };
}

/** A batch override, when present, replaces the product's reward entirely. */
export function effectiveReward(
  product: { reward?: Partial<Reward> | null },
  batch: { rewardOverride?: Partial<Reward> | null },
): Reward {
  return normalizeReward(batch.rewardOverride ?? product.reward);
}

export function hasAnyReward(r: Reward): boolean {
  return r.warrantyMonths > 0 || r.loyaltyPoints > 0 || r.certificateUrl !== "";
}

/** Warranty and points are tied to a person, so they need a registered phone. */
export function needsRegistration(r: Reward): boolean {
  return r.warrantyMonths > 0 || r.loyaltyPoints > 0;
}

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** What the public scan page may show before a claim: the perks on offer, not the certificate link. */
export function publicOffer(r: Reward) {
  return {
    warrantyMonths: r.warrantyMonths,
    loyaltyPoints: r.loyaltyPoints,
    certificate: r.certificateUrl ? { label: r.certificateLabel || "Lab report" } : null,
  };
}
