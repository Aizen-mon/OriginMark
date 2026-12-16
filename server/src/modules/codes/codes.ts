import { createPrivateKey, type KeyObject } from "node:crypto";
import type { Types } from "mongoose";
import { SigningKey } from "../../db/models.js";
import { decrypt, ed25519Sign, ed25519Verify, encrypt, generateEd25519, randomId } from "../../lib/crypto.js";

/**
 * Code format printed in each QR:  <kid>.<serial>.<signature>
 *   kid       8-char key id of the brand's Ed25519 key
 *   serial    16-char random unit id (96 bits, unguessable)
 *   signature Ed25519 over "om1|<kid>|<serial>" (86 chars, base64url)
 * The signature means codes can't be minted without the brand's private key, and
 * any copy can be checked against the public key even offline.
 */
const CODE_RE = /^([A-Za-z0-9_-]{8})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{86})$/;

export interface ParsedCode {
  kid: string;
  serial: string;
  signature: string;
}

export function signingMessage(kid: string, serial: string): string {
  return `om1|${kid}|${serial}`;
}

export function parseCode(code: string): ParsedCode | null {
  const m = CODE_RE.exec(code.trim());
  if (!m) return null;
  return { kid: m[1]!, serial: m[2]!, signature: m[3]! };
}

export function formatCode(p: ParsedCode): string {
  return `${p.kid}.${p.serial}.${p.signature}`;
}

export function scanUrl(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/s/${code}`;
}

function newKeyDoc(brandId: Types.ObjectId, masterKey: string) {
  const { publicKeyPem, privateKeyPem } = generateEd25519();
  return { brandId, kid: cleanRandomId(6), publicKeyPem, privateKeyEnc: encrypt(privateKeyPem, masterKey) };
}

export async function getOrCreateSigningKey(brandId: Types.ObjectId, masterKey: string) {
  const existing = await SigningKey.findOne({ brandId, active: true }).select("+privateKeyEnc").lean();
  if (existing) return existing;
  try {
    return (await SigningKey.create(newKeyDoc(brandId, masterKey))).toObject();
  } catch (err) {
    // Another request created it first (one active key per brand is enforced by an index).
    if ((err as { code?: number }).code === 11000) {
      const raced = await SigningKey.findOne({ brandId, active: true }).select("+privateKeyEnc").lean();
      if (raced) return raced;
    }
    throw err;
  }
}

/** Retires the active key (its codes keep verifying) and makes a new one for future batches. */
export async function rotateSigningKey(brandId: Types.ObjectId, masterKey: string) {
  const doc = newKeyDoc(brandId, masterKey);
  await SigningKey.updateMany({ brandId, active: true }, { $set: { active: false, retiredAt: new Date() } });
  return (await SigningKey.create(doc)).toObject();
}

export interface UnitSigner {
  kid: string;
  sign(serial: string): string;
}

export async function unitSigner(brandId: Types.ObjectId, masterKey: string): Promise<UnitSigner> {
  const key = await getOrCreateSigningKey(brandId, masterKey);
  const privateKey: KeyObject = createPrivateKey(decrypt(key.privateKeyEnc, masterKey));
  return {
    kid: key.kid,
    sign: (serial) => ed25519Sign(signingMessage(key.kid, serial), privateKey),
  };
}

/** Random base64url id that starts with a letter or digit (keeps CSV cells and URLs clean). */
function cleanRandomId(bytes: number): string {
  for (;;) {
    const id = randomId(bytes);
    if (/^[A-Za-z0-9]/.test(id)) return id;
  }
}

export function newSerial(): string {
  return cleanRandomId(12);
}

export type VerifyResult =
  | { ok: true; parsed: ParsedCode; brandId: Types.ObjectId }
  | { ok: false; reason: "malformed" | "unknown_key" | "bad_signature" | "revoked_key"; brandId?: Types.ObjectId };

export async function verifyCode(code: string): Promise<VerifyResult> {
  const parsed = parseCode(code);
  if (!parsed) return { ok: false, reason: "malformed" };
  const key = await SigningKey.findOne({ kid: parsed.kid }).lean();
  if (!key) return { ok: false, reason: "unknown_key" };
  if (key.revokedAt) return { ok: false, reason: "revoked_key", brandId: key.brandId };
  const valid = ed25519Verify(signingMessage(parsed.kid, parsed.serial), parsed.signature, key.publicKeyPem);
  if (!valid) return { ok: false, reason: "bad_signature", brandId: key.brandId };
  return { ok: true, parsed, brandId: key.brandId };
}
