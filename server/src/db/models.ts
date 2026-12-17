import mongoose, { Schema, type InferSchemaType, type Types } from "mongoose";

// Unknown fields in filters are dropped. Every request input is parsed by a zod
// schema into plain strings/numbers before it reaches a query, so user input can
// never smuggle in operators like { "$gt": "" } or an unescaped regex.
mongoose.set("strictQuery", true);

const opts = { timestamps: true } as const;

/** A brand workspace. Every other document carries brandId and is only queried through it. */
const brandSchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, maxlength: 60 },
    createdBy: { type: String, required: true },
    settings: {
      phoneCapture: { type: Boolean, default: false },
      // How many distinct cities a single unit may appear in before raising an alert.
      cityAlertThreshold: { type: Number, default: 2, min: 2, max: 20 },
      // Shown to shoppers on warning and recall pages so they know who to contact.
      supportEmail: { type: String, default: "", maxlength: 200 },
      supportPhone: { type: String, default: "", maxlength: 20 },
    },
  },
  opts,
);

const membershipSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    userId: { type: String, required: true },
    role: { type: String, enum: ["owner", "admin", "viewer"], required: true },
  },
  opts,
);
membershipSchema.index({ brandId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });

/** Per-brand Ed25519 key. The private key is stored encrypted with MASTER_ENCRYPTION_KEY. */
const signingKeySchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
    kid: { type: String, required: true, unique: true },
    publicKeyPem: { type: String, required: true },
    privateKeyEnc: { type: String, required: true, select: false },
    // The one active key signs new batches. Retired keys still verify the codes they
    // signed; a revoked key (leaked, say) makes its codes fail verification.
    active: { type: Boolean, default: true },
    retiredAt: { type: Date },
    revokedAt: { type: Date },
    revokedBy: { type: String },
  },
  opts,
);
// At most one active key per brand, even if two rotations race.
signingKeySchema.index({ brandId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: "one_active_key" });

/**
 * What a shopper gets for claiming a unit. A perk is on when its value is set:
 * warrantyMonths > 0, loyaltyPoints > 0, certificateUrl non-empty.
 */
const rewardSchema = new Schema(
  {
    warrantyMonths: { type: Number, default: 0, min: 0, max: 120 },
    loyaltyPoints: { type: Number, default: 0, min: 0, max: 100_000 },
    certificateUrl: { type: String, default: "", maxlength: 500 },
    certificateLabel: { type: String, default: "", maxlength: 80 },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    name: { type: String, required: true, maxlength: 160 },
    sku: { type: String, required: true, maxlength: 64 },
    category: { type: String, default: "", maxlength: 80 },
    description: { type: String, default: "", maxlength: 2000 },
    imageUrl: { type: String, default: "", maxlength: 500 },
    // Free-form product facts shown on the scan page (flavour, size, net weight...).
    attributes: { type: Map, of: String, default: {} },
    reward: { type: rewardSchema, default: () => ({}) },
  },
  opts,
);
productSchema.index({ brandId: 1, sku: 1 }, { unique: true });

const batchSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    batchNumber: { type: String, required: true, maxlength: 64 },
    quantity: { type: Number, required: true, min: 1 },
    mfgDate: { type: Date },
    expiryDate: { type: Date },
    status: { type: String, enum: ["active", "recalled"], default: "active" },
    // When set, replaces the product's reward for units in this batch.
    rewardOverride: { type: rewardSchema, default: null },
    // Where this batch is meant to be sold: country codes ("IN"), regions or cities.
    // Scans elsewhere add risk (diverted or grey-market stock). Empty: anywhere.
    markets: { type: [String], default: [] },
    createdBy: { type: String, required: true },
  },
  opts,
);
batchSchema.index({ brandId: 1, batchNumber: 1 }, { unique: true });

/** One physical unit = one signed code. */
const unitSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    batchId: { type: Schema.Types.ObjectId, ref: "Batch", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    seq: { type: Number, required: true },
    serial: { type: String, required: true, unique: true },
    kid: { type: String, required: true },
    signature: { type: String, required: true },
    scanCount: { type: Number, default: 0 },
    firstScanAt: Date,
    lastScanAt: Date,
    cities: { type: [String], default: [] },
    claimedAt: Date,
    claimCity: String,
    claimDeviceHash: String,
    // Highest risk seen on any scan of this unit, and why.
    riskScore: { type: Number, default: 0 },
    riskReasons: { type: [String], default: [] },
  },
  { timestamps: false },
);
unitSchema.index({ brandId: 1, batchId: 1, seq: 1 });

const scanEventSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    unitId: { type: Schema.Types.ObjectId, ref: "Unit" },
    batchId: { type: Schema.Types.ObjectId, ref: "Batch" },
    productId: { type: Schema.Types.ObjectId, ref: "Product" },
    at: { type: Date, default: () => new Date() },
    result: {
      type: String,
      enum: ["first_scan", "repeat_scan", "already_claimed", "suspicious", "recalled", "invalid_signature", "revoked_key"],
      required: true,
    },
    city: String,
    region: String,
    country: String,
    lat: Number,
    lng: Number,
    deviceHash: String,
    ipHash: String,
    // Fraud risk of this scan: 0..100, which signals fired, and the inputs, kept so a
    // model can be trained on them later (see the risk training export).
    risk: {
      score: Number,
      level: { type: String, enum: ["low", "medium", "high"] },
      signals: [String],
      model: String,
    },
    features: { type: Schema.Types.Mixed },
  },
  { timestamps: false },
);
scanEventSchema.index({ brandId: 1, at: -1 });
scanEventSchema.index({ unitId: 1, at: -1 });
scanEventSchema.index({ brandId: 1, deviceHash: 1, at: -1 });
scanEventSchema.index({ brandId: 1, ipHash: 1, result: 1, at: -1 });
scanEventSchema.index({ brandId: 1, "risk.level": 1, at: -1 });

const alertSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    unitId: { type: Schema.Types.ObjectId, ref: "Unit" },
    batchId: { type: Schema.Types.ObjectId, ref: "Batch" },
    productId: { type: Schema.Types.ObjectId, ref: "Product" },
    type: { type: String, enum: ["multi_city", "post_claim_scan", "forged_code", "high_risk"], required: true },
    message: { type: String, required: true },
    cities: { type: [String], default: [] },
    status: { type: String, enum: ["open", "acknowledged"], default: "open" },
    riskScore: { type: Number, default: 0 },
    reasons: { type: [String], default: [] },
    // The brand's verdict after looking into it. These labels are what a fraud
    // model would learn from.
    resolution: { type: String, enum: ["confirmed_fake", "false_alarm", null], default: null },
    resolvedBy: String,
    resolvedAt: Date,
  },
  opts,
);
alertSchema.index({ brandId: 1, status: 1, createdAt: -1 });
alertSchema.index({ unitId: 1, type: 1 });

/** A customer who claimed a unit. Phone is optional, consented, and encrypted at rest. */
const claimSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    unitId: { type: Schema.Types.ObjectId, ref: "Unit", required: true, unique: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    city: String,
    phoneEnc: { type: String, select: false },
    phoneLast4: String,
    consentAt: Date,
    customerId: { type: Schema.Types.ObjectId, ref: "Customer" },
    // Perks granted for this claim (snapshotted, so later config changes don't alter them).
    rewards: {
      warrantyUntil: Date,
      points: { type: Number, default: 0 },
      certificateUrl: String,
      certificateLabel: String,
      grantedAt: Date,
      registering: Boolean,
    },
  },
  opts,
);
claimSchema.index({ brandId: 1, createdAt: -1 });

/**
 * A registered shopper of one brand, keyed by a keyed hash of their phone so the
 * same number collects points across claims without being stored in clear text.
 */
const customerSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    phoneHash: { type: String, required: true },
    phoneEnc: { type: String, required: true, select: false },
    phoneLast4: { type: String, required: true },
    points: { type: Number, default: 0 },
    claims: { type: Number, default: 0 },
    consentAt: { type: Date, required: true },
    lastClaimAt: Date,
    // Set when the shopper uses the stop link in a follow-up; no more follow-ups after that.
    optedOutAt: Date,
    lastMessageAt: Date,
  },
  opts,
);
customerSchema.index({ brandId: 1, phoneHash: 1 }, { unique: true });
customerSchema.index({ brandId: 1, points: -1 });

/**
 * A one-time code texted to a shopper to prove they own the phone number they
 * entered, before warranty and points are tied to it. Only hashes are stored.
 */
const otpChallengeSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    unitId: { type: Schema.Types.ObjectId, ref: "Unit", required: true },
    deviceHash: { type: String, required: true },
    phoneHash: { type: String, required: true },
    phoneEnc: { type: String, required: true },
    phoneLast4: { type: String, required: true },
    codeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    sends: { type: Number, default: 1 },
    lastSentAt: { type: Date, required: true },
    verifiedAt: { type: Date },
    // Mongo deletes the record a day after it was made.
    purgeAt: { type: Date, required: true },
  },
  opts,
);
otpChallengeSchema.index({ unitId: 1, deviceHash: 1 });
otpChallengeSchema.index({ phoneHash: 1, lastSentAt: -1 });
otpChallengeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

/** An emailed invitation to join a brand workspace. The link carries the token; we store its hash. */
const inviteSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
    email: { type: String, required: true, lowercase: true, maxlength: 254 },
    role: { type: String, enum: ["admin", "viewer"], required: true },
    tokenHash: { type: String, required: true, unique: true },
    invitedBy: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    emailedAt: { type: Date },
    acceptedAt: { type: Date },
    acceptedBy: { type: String },
    revokedAt: { type: Date },
  },
  opts,
);

/** A follow-up the brand sends to consented customers, e.g. "reorder reminder 25 days after claim". */
const followUpRuleSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
    name: { type: String, required: true, maxlength: 80 },
    enabled: { type: Boolean, default: false },
    trigger: { type: String, enum: ["after_claim", "before_warranty_end"], required: true },
    days: { type: Number, required: true, min: 0, max: 730 },
    channel: { type: String, enum: ["sms", "whatsapp"], required: true },
    message: { type: String, required: true, maxlength: 480 },
    linkUrl: { type: String, default: "", maxlength: 500 },
    // Empty means every product.
    productIds: { type: [Schema.Types.ObjectId], default: [] },
    // WhatsApp needs a template approved by Meta: its name (Meta) or Content SID (Twilio).
    waTemplate: {
      name: { type: String, default: "", maxlength: 120 },
      contentSid: { type: String, default: "", maxlength: 64 },
      language: { type: String, default: "en", maxlength: 10 },
    },
    createdBy: { type: String, required: true },
  },
  opts,
);

/** One follow-up sent (or tried) for one claim. Unique per rule and claim, so nothing is sent twice. */
const followUpSendSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    ruleId: { type: Schema.Types.ObjectId, ref: "FollowUpRule", required: true },
    claimId: { type: Schema.Types.ObjectId, ref: "Claim", required: true },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", required: true },
    channel: { type: String, enum: ["sms", "whatsapp"], required: true },
    status: { type: String, enum: ["sending", "sent", "failed"], required: true },
    error: { type: String, maxlength: 300 },
    providerId: String,
    phoneLast4: String,
  },
  opts,
);
followUpSendSchema.index({ ruleId: 1, claimId: 1 }, { unique: true });
followUpSendSchema.index({ brandId: 1, createdAt: -1 });
export const MARKETPLACES = [
  "amazon",
  "flipkart",
  "meesho",
  "nykaa",
  "healthkart",
  "jiomart",
  "tata_cliq",
  "myntra",
  "brand_website",
  "instagram_whatsapp",
  "gym_or_local_store",
  "pharmacy",
  "other",
] as const;

/**
 * A seller shoppers say they bought from, per brand. Built up from purchase
 * reports; the brand marks each one authorized, suspicious or blocked.
 */
const sellerSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    // marketplace + normalized name (or link), so spelling variants group together.
    key: { type: String, required: true, maxlength: 200 },
    marketplace: { type: String, enum: MARKETPLACES, required: true },
    name: { type: String, maxlength: 120 },
    url: { type: String, maxlength: 500 },
    status: { type: String, enum: ["unreviewed", "authorized", "suspicious", "blocked"], default: "unreviewed" },
    note: { type: String, maxlength: 500 },
    reports: { type: Number, default: 0 },
    warningReports: { type: Number, default: 0 },
    cities: { type: [String], default: [] },
    lastReportAt: Date,
  },
  opts,
);
sellerSchema.index({ brandId: 1, key: 1 }, { unique: true });
sellerSchema.index({ brandId: 1, lastReportAt: -1 });

/** One shopper's answer to "where did you buy this pack?". */
const purchaseReportSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
    unitId: { type: Schema.Types.ObjectId, ref: "Unit", required: true },
    batchId: { type: Schema.Types.ObjectId, ref: "Batch", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    deviceHash: { type: String, required: true },
    // What the shopper's scan showed when they reported: a warning means the pack
    // already looked copied or claimed by someone else.
    scanStatus: { type: String, required: true },
    warning: { type: Boolean, default: false },
    price: { type: Number, min: 0, max: 10_000_000 },
    city: String,
    receiptId: { type: Schema.Types.ObjectId, ref: "ReceiptImage" },
  },
  opts,
);
purchaseReportSchema.index({ unitId: 1, deviceHash: 1 }, { unique: true });
purchaseReportSchema.index({ brandId: 1, sellerId: 1, createdAt: -1 });

/** Receipt photos, kept small (resized in the browser) and only readable by the brand. */
const receiptImageSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
    contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
    data: { type: Buffer, required: true },
  },
  opts,
);

export const Brand = mongoose.model("Brand", brandSchema);
export const Membership = mongoose.model("Membership", membershipSchema);
export const SigningKey = mongoose.model("SigningKey", signingKeySchema);
export const Product = mongoose.model("Product", productSchema);
export const Batch = mongoose.model("Batch", batchSchema);
export const Unit = mongoose.model("Unit", unitSchema);
export const ScanEvent = mongoose.model("ScanEvent", scanEventSchema);
export const Alert = mongoose.model("Alert", alertSchema);
export const Claim = mongoose.model("Claim", claimSchema);
export const Customer = mongoose.model("Customer", customerSchema);
export const OtpChallenge = mongoose.model("OtpChallenge", otpChallengeSchema);
export const Invite = mongoose.model("Invite", inviteSchema);
export const FollowUpRule = mongoose.model("FollowUpRule", followUpRuleSchema);
export const FollowUpSend = mongoose.model("FollowUpSend", followUpSendSchema);
export const Seller = mongoose.model("Seller", sellerSchema);
export const PurchaseReport = mongoose.model("PurchaseReport", purchaseReportSchema);
export const ReceiptImage = mongoose.model("ReceiptImage", receiptImageSchema);

export type BrandDoc = InferSchemaType<typeof brandSchema> & { _id: Types.ObjectId };
export type Role = "owner" | "admin" | "viewer";
