export type Role = "owner" | "admin" | "viewer";

export interface Brand {
  id: string;
  name: string;
  slug: string;
  role: Role;
  settings: { phoneCapture: boolean; cityAlertThreshold: number };
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  description: string;
  imageUrl: string;
  attributes: Record<string, string>;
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
  unitsScanned: number;
  unitsClaimed: number;
  createdAt: string;
}

export interface Alert {
  id: string;
  type: "multi_city" | "post_claim_scan" | "forged_code";
  status: "open" | "acknowledged";
  message: string;
  cities: string[];
  productName: string | null;
  batchNumber: string | null;
  unitId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Dashboard {
  range: { days: number };
  totals: { units: number; batches: number; scans: number; warnings: number; claims: number; openAlerts: number };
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

export interface ScanResult {
  status: ScanStatus;
  brand?: { name: string; phoneCapture: boolean };
  product?: Product;
  batch?: { batchNumber: string; mfgDate: string | null; expiryDate: string | null; recalled: boolean };
  unit?: { seq: number; scanCount: number; firstScanAt: string };
  previousScans?: { at: string; city: string | null; country: string | null }[];
  claim?: { claimedAt: string; city: string | null } | null;
  canClaim?: boolean;
}
