import { z } from "zod";
import { parse } from "../src/middleware/validate.js";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, ed25519Sign, ed25519Verify, encrypt, generateEd25519 } from "../src/lib/crypto.js";
import { csvCell, parseCsv, toCsv } from "../src/lib/csv.js";
import { formatCode, parseCode, signingMessage } from "../src/modules/codes/codes.js";
import { loadEnv } from "../src/config/env.js";
import { normalizePhone } from "../src/modules/scans/service.js";
import { cleanText, escapeRegex } from "../src/lib/text.js";

const key = randomBytes(32).toString("base64");

describe("encryption at rest", () => {
  it("round-trips", () => {
    expect(decrypt(encrypt("secret", key), key)).toBe("secret");
  });
  it("uses a fresh IV each time", () => {
    expect(encrypt("x", key)).not.toBe(encrypt("x", key));
  });
  it("rejects tampered ciphertext", () => {
    const parts = encrypt("secret", key).split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decrypt(parts.join("."), key)).toThrow();
  });
  it("rejects the wrong key", () => {
    expect(() => decrypt(encrypt("secret", key), randomBytes(32).toString("base64"))).toThrow();
  });
});

describe("Ed25519 unit codes", () => {
  const { publicKeyPem, privateKeyPem } = generateEd25519();
  const kid = "AbCdEf12";
  const serial = "abcdefghijklmnop";
  const signature = ed25519Sign(signingMessage(kid, serial), privateKeyPem);

  it("verifies a genuine code", () => {
    expect(ed25519Verify(signingMessage(kid, serial), signature, publicKeyPem)).toBe(true);
  });
  it("rejects a code whose serial was changed", () => {
    expect(ed25519Verify(signingMessage(kid, "abcdefghijklmnoq"), signature, publicKeyPem)).toBe(false);
  });
  it("rejects a signature from another key", () => {
    const other = generateEd25519();
    expect(ed25519Verify(signingMessage(kid, serial), signature, other.publicKeyPem)).toBe(false);
  });
  it("parses and formats the printed code", () => {
    const code = formatCode({ kid, serial, signature });
    expect(parseCode(code)).toEqual({ kid, serial, signature });
    expect(parseCode(`${code}x`)).toBeNull();
    expect(parseCode("not-a-code")).toBeNull();
    expect(parseCode(`${kid}.${serial}.${signature.slice(1)}`)).toBeNull();
  });
});

describe("CSV", () => {
  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1")).toBe(`"'+1"`);
    expect(csvCell("@SUM(A1)")).toBe(`"'@SUM(A1)"`);
    expect(csvCell("normal")).toBe(`"normal"`);
  });
  it("round-trips quoted fields", () => {
    const text = toCsv(["a", "b"], [["x,y", 'say "hi"']]);
    expect(parseCsv(text)).toEqual([["a", "b"], ["x,y", 'say "hi"']]);
  });
  it("skips blank lines", () => {
    expect(parseCsv("a,b\n\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("environment", () => {
  const good = {
    MONGODB_URI: "mongodb://x",
    CORS_ORIGINS: "https://app.example.com",
    PUBLIC_SCAN_BASE_URL: "https://app.example.com",
    MASTER_ENCRYPTION_KEY: key,
    HASH_PEPPER: key,
  };
  it("accepts a complete config", () => {
    expect(loadEnv(good).CORS_ORIGINS).toEqual(["https://app.example.com"]);
  });
  it("refuses to start without secrets", () => {
    expect(() => loadEnv({ ...good, MASTER_ENCRYPTION_KEY: undefined })).toThrow(/MASTER_ENCRYPTION_KEY/);
    expect(() => loadEnv({ ...good, HASH_PEPPER: "short" })).toThrow(/HASH_PEPPER/);
  });
  it("requires Clerk keys and explicit origins in production", () => {
    expect(() => loadEnv({ ...good, NODE_ENV: "production" })).toThrow(/CLERK/);
    expect(() =>
      loadEnv({ ...good, NODE_ENV: "production", CLERK_SECRET_KEY: "sk", CLERK_PUBLISHABLE_KEY: "pk", SMS_PROVIDER: "off", MESSAGING_PROVIDER: "off", CORS_ORIGINS: "*" }),
    ).toThrow(/CORS_ORIGINS/);
  });

  it("refuses the console SMS sender in production and checks provider keys", () => {
    const prod = { ...good, NODE_ENV: "production", CLERK_SECRET_KEY: "sk", CLERK_PUBLISHABLE_KEY: "pk", MESSAGING_PROVIDER: "off" };
    expect(() => loadEnv(prod)).toThrow(/SMS_PROVIDER=console/);
    expect(() => loadEnv({ ...prod, SMS_PROVIDER: "msg91" })).toThrow(/MSG91_AUTH_KEY, MSG91_TEMPLATE_ID/);
    expect(() => loadEnv({ ...prod, SMS_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "AC1" })).toThrow(/TWILIO_AUTH_TOKEN/);
    expect(() => loadEnv({ ...good, EMAIL_PROVIDER: "resend" })).toThrow(/RESEND_API_KEY/);
    expect(loadEnv({ ...prod, SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "k", MSG91_TEMPLATE_ID: "t" }).SMS_PROVIDER).toBe("msg91");
  });

  it("checks follow-up messaging settings", () => {
    const prod = { ...good, NODE_ENV: "production", CLERK_SECRET_KEY: "sk", CLERK_PUBLISHABLE_KEY: "pk", SMS_PROVIDER: "off" };
    expect(() => loadEnv(prod)).toThrow(/MESSAGING_PROVIDER=console/);
    expect(() => loadEnv({ ...good, MESSAGING_PROVIDER: "meta" })).toThrow(/WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID/);
    expect(() => loadEnv({ ...good, MESSAGING_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" })).toThrow(/TWILIO_WHATSAPP_FROM/);
    expect(() => loadEnv({ ...good, FOLLOWUP_TIMEZONE: "Mars/Base" })).toThrow(/unknown time zone/);
    expect(loadEnv({ ...good, MESSAGING_PROVIDER: "meta", WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" }).WHATSAPP_API_VERSION).toBe("v23.0");
  });
});

describe("validation messages", () => {
  const schema = z.object({
    batchNumber: z.string().min(2).max(5),
    quantity: z.number().int().min(1).max(10_000),
    email: z.email(),
    phone: z.string().regex(/^\d+$/, "enter digits only"),
  });
  const msg = (data: unknown) => {
    try {
      parse(schema, data);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const ok = { batchNumber: "B-1", quantity: 5, email: "a@b.co", phone: "123" };
  it("names the field in plain words and explains the rule", () => {
    expect(msg({ ...ok, batchNumber: "B" })).toBe("Batch number: must be at least 2 characters");
    expect(msg({ ...ok, quantity: 20_000 })).toBe("Quantity: must be at most 10,000");
    expect(msg({ ...ok, email: "nope" })).toBe("Email: enter a valid email address");
    expect(msg({ ...ok, quantity: undefined })).toBe("Quantity: is required");
    expect(msg({ ...ok, phone: "x" })).toBe("Phone: enter digits only");
  });
});

describe("input cleaning", () => {
  it("normalises phone numbers", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("+919876543210");
    expect(() => normalizePhone("12")).toThrow();
    expect(() => normalizePhone("+91<script>")).toThrow();
  });
  it("strips control characters and escapes regex", () => {
    expect(cleanText("  a\u0000b  ")).toBe("ab");
    expect(escapeRegex(".*")).toBe("\\.\\*");
  });
});
