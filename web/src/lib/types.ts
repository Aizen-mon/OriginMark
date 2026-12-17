export type Role = "owner" | "admin" | "viewer";

export interface Brand {
  id: string;
  name: string;
  slug: string;
  role: Role;
  openAlerts?: number;
  settings: { phoneCapture: boolean; cityAlertThreshold: number; supportEmail?: string; supportPhone?: string };
}

export interface Reward {
  warrantyMonths: number;
  loyaltyPoints: number;
  certificateUrl: string;
  certificateLabel: string;
}

export const emptyReward: Reward = { warrantyMonths: 0, loyaltyPoints: 0, certificateUrl: "", certificateLabel: "" };

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  description: string;
  imageUrl: string;
  attributes: Record<string, string>;
  reward: Reward;
}

export interface Batch {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  batchNumber: string;
  quantity: number;
  mfgDate: string | null;
  expiryDate: string | null;
  status: "active" | "recalled";
  rewardOverride: Reward | null;
  unitsScanned: number;
  unitsClaimed: number;
  unitsHighRisk?: number;
  maxRisk?: number;
  markets: string[];
  createdAt: string;
}

export interface Alert {
  id: string;
  type: "multi_city" | "post_claim_scan" | "forged_code" | "high_risk";
  status: "open" | "acknowledged";
  riskScore: number;
  reasons: string[];
  resolution: "confirmed_fake" | "false_alarm" | null;
  message: string;
  cities: string[];
  productName: string | null;
  batchNumber: string | null;
  unitId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RiskSummary {
  levels: { low: number; medium: number; high: number };
  signals: { id: string; label: string; scans: number }[];
  batches: { batchId: string; batchNumber: string; scans: number; high: number; medium: number; avgScore: number }[];
}

export interface Dashboard {
  range: { days: number };
  totals: { products: number; scansAllTime: number; units: number; batches: number; scans: number; warnings: number; claims: number; openAlerts: number };
  byCity: { city: string; country: string | null; scans: number; warnings: number }[];
  byDay: { date: string; scans: number; warnings: number }[];
  hotspots: { lat: number; lng: number; scans: number; warnings: number; city: string | null }[];
}

export type ScanStatus =
  | "invalid"
  | "first_scan"
  | "repeat_scan"
  | "claimed_by_you"
  | "already_claimed"
  | "suspicious"
  | "recalled";

export interface RewardOffer {
  warrantyMonths: number;
  loyaltyPoints: number;
  certificate: { label: string } | null;
}

export interface MyRewards {
  registered: boolean;
  phoneLast4: string | null;
  warrantyUntil: string | null;
  points: number;
  totalPoints: number | null;
  certificate: { url: string; label: string } | null;
}

export interface Verification {
  challengeId: string;
  phoneLast4: string;
  expiresAt: string;
  resendAfterSeconds: number;
  /** Local development only: the server's console SMS sender shares the code. */
  devCode?: string;
}

export interface ClaimResult {
  claimedAt: string;
  city: string | null;
  rewards: MyRewards;
  /** Present when a phone was entered and must be confirmed with a texted code. */
  verification?: Verification | { error: string } | null;
}

export interface ScanResult {
  status: ScanStatus;
  /** For invalid codes: "revoked_key" when the brand withdrew the key that signed it. */
  reason?: "revoked_key";
  brand?: { name: string; phoneCapture: boolean; support?: { email: string | null; phone: string | null } };
  product?: Omit<Product, "reward">;
  rewards?: { offer: RewardOffer | null; mine: MyRewards | null };
  batch?: { batchNumber: string; mfgDate: string | null; expiryDate: string | null; recalled: boolean };
  unit?: { seq: number; scanCount: number; firstScanAt: string };
  previousScans?: { at: string; city: string | null; country: string | null }[];
  claim?: { claimedAt: string; city: string | null } | null;
  canClaim?: boolean;
}

export type FollowUpChannel = "sms" | "whatsapp";

export interface FollowUpRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: "after_claim" | "before_warranty_end";
  days: number;
  channel: FollowUpChannel;
  message: string;
  linkUrl: string;
  productIds: string[];
  waTemplate: { name: string; contentSid: string; language: string };
  sent: number;
  failed: number;
}

export interface FollowUpsData {
  provider: { name: string; channels: FollowUpChannel[] } | null;
  timeZone: string;
  summary: { reachable: number; optedOut: number; sent30: number; failed30: number };
  rules: FollowUpRule[];
  recent: { id: string; ruleName: string; channel: FollowUpChannel; status: "sending" | "sent" | "failed"; error: string | null; phone: string | null; at: string }[];
}

export type InsightsStatus = { enabled: true; model: string } | { enabled: false; model?: string; message: string };

export interface InsightsReply {
  reply: string;
  toolCalls: { tool: string; input: unknown; ok: boolean }[];
  stopped?: "limit";
}

export type SellerStatus = "unreviewed" | "authorized" | "suspicious" | "blocked";

export interface Seller {
  id: string;
  marketplace: string;
  marketplaceLabel: string;
  name: string | null;
  url: string | null;
  status: SellerStatus;
  note: string | null;
  reports: number;
  warningReports: number;
  flaggedUnits: number;
  /** 0..100: how strongly shopper reports point at this seller selling copies. */
  score: number;
  cities: string[];
  firstReportAt: string | null;
  lastReportAt: string | null;
}

export interface SellerReport {
  id: string;
  productName: string;
  batchNumber: string;
  city: string | null;
  price: number | null;
  scanStatus: string;
  warning: boolean;
  packFlagged: boolean;
  receiptId: string | null;
  reportedAt: string;
}

export interface SellerTriage {
  source: "ai" | "rules";
  model: string | null;
  note?: string;
  summary: string;
  sellersConsidered: number;
  generatedAt: string;
  groups: {
    sellers: { id: string; name: string | null; marketplaceLabel: string; status: SellerStatus; score: number; reports: number }[];
    likelySameSeller: boolean;
    priority: "high" | "medium" | "low";
    reason: string;
    suggestedAction: "request_takedown" | "investigate" | "watch" | "check_if_authorized";
  }[];
}
