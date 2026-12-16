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
    active: { type: Boolean, default: true },
  },
  opts,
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
      enum: ["first_scan", "repeat_scan", "already_claimed", "suspicious", "recalled", "invalid_signature"],
      required: true,
    },
    city: String,
    region: String,
    country: String,
    lat: Number,
    lng: Number,
    deviceHash: String,
    ipHash: String,
  },
  { timestamps: false },
);
scanEventSchema.index({ brandId: 1, at: -1 });
scanEventSchema.index({ unitId: 1, at: -1 });

const alertSchema = new Schema(
  {
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", required: true },
    unitId: { type: Schema.Types.ObjectId, ref: "Unit" },
    batchId: { type: Schema.Types.ObjectId, ref: "Batch" },
    productId: { type: Schema.Types.ObjectId, ref: "Product" },
    type: { type: String, enum: ["multi_city", "post_claim_scan", "forged_code"], required: true },
    message: { type: String, required: true },
    cities: { type: [String], default: [] },
    status: { type: String, enum: ["open", "acknowledged"], default: "open" },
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
  },
  opts,
);
claimSchema.index({ brandId: 1, createdAt: -1 });

export const Brand = mongoose.model("Brand", brandSchema);
export const Membership = mongoose.model("Membership", membershipSchema);
export const SigningKey = mongoose.model("SigningKey", signingKeySchema);
export const Product = mongoose.model("Product", productSchema);
export const Batch = mongoose.model("Batch", batchSchema);
export const Unit = mongoose.model("Unit", unitSchema);
export const ScanEvent = mongoose.model("ScanEvent", scanEventSchema);
export const Alert = mongoose.model("Alert", alertSchema);
export const Claim = mongoose.model("Claim", claimSchema);

export type BrandDoc = InferSchemaType<typeof brandSchema> & { _id: Types.ObjectId };
export type Role = "owner" | "admin" | "viewer";
