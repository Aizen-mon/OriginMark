import { Types } from "mongoose";
import { Batch, Product, Unit } from "../../db/models.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { newSerial, unitSigner } from "../codes/codes.js";

export const MAX_UNITS_PER_BATCH = 20_000;
const INSERT_CHUNK = 2_000;

export interface NewBatch {
  productId: string;
  batchNumber: string;
  quantity: number;
  mfgDate?: Date;
  expiryDate?: Date;
  rewardOverride?: Record<string, unknown> | null;
  markets?: string[];
}

export async function createBatchWithUnits(
  brandId: Types.ObjectId,
  input: NewBatch,
  userId: string,
  masterKey: string,
) {
  if (!Types.ObjectId.isValid(input.productId)) throw notFound("Product");
  const product = await Product.findOne({ brandId, _id: input.productId }).lean();
  if (!product) throw notFound("Product");
  if (input.quantity < 1 || input.quantity > MAX_UNITS_PER_BATCH) {
    throw badRequest(`quantity must be between 1 and ${MAX_UNITS_PER_BATCH}`);
  }
  if (input.mfgDate && input.expiryDate && input.expiryDate <= input.mfgDate) {
    throw badRequest("expiryDate must be after mfgDate");
  }
  if (await Batch.exists({ brandId, batchNumber: input.batchNumber })) {
    throw conflict(`Batch ${input.batchNumber} already exists`);
  }

  const batch = await Batch.create({ ...input, productId: product._id, brandId, createdBy: userId });
  try {
    const signer = await unitSigner(brandId, masterKey);
    for (let start = 0; start < input.quantity; start += INSERT_CHUNK) {
      const end = Math.min(start + INSERT_CHUNK, input.quantity);
      const docs = [];
      for (let seq = start + 1; seq <= end; seq++) {
        const serial = newSerial();
        docs.push({
          brandId,
          batchId: batch._id,
          productId: product._id,
          seq,
          serial,
          kid: signer.kid,
          signature: signer.sign(serial),
        });
      }
      await Unit.insertMany(docs, { ordered: false });
    }
  } catch (err) {
    // Don't leave a half-generated batch behind.
    await Unit.deleteMany({ brandId, batchId: batch._id });
    await Batch.deleteOne({ _id: batch._id });
    throw err;
  }
  return batch.toObject();
}
