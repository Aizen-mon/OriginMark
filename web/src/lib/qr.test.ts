import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import { codeFromQrText, decodeImageData } from "./qr";

const CODE = `AbCdEf12.abcdefghijklmnop.${"x".repeat(86)}`;

/** Renders a QR to RGBA pixels, like a camera frame would provide. */
function render(text: string, scale = 4, quiet = 4) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.floor(y / scale) - quiet;
      const c = Math.floor(x / scale) - quiet;
      if (r >= 0 && c >= 0 && r < n && c < n && qr.modules.get(r, c)) {
        const i = (y * size + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
  }
  return { data, size };
}

describe("QR reading", () => {
  it("decodes a printed OriginMark label back to its code", () => {
    const url = `https://verify.example.com/s/${CODE}`;
    const { data, size } = render(url);
    const text = decodeImageData(data, size, size);
    expect(text).toBe(url);
    expect(codeFromQrText(text!)).toBe(CODE);
  });

  it("accepts a bare code and codes from any OriginMark host", () => {
    expect(codeFromQrText(CODE)).toBe(CODE);
    expect(codeFromQrText(`http://localhost:5173/s/${CODE}?utm=x`)).toBe(CODE);
  });

  it("rejects QR codes that aren't OriginMark codes", () => {
    expect(codeFromQrText("https://evil.example.com/login")).toBeNull();
    expect(codeFromQrText("WIFI:S:home;T:WPA;P:secret;;")).toBeNull();
    expect(codeFromQrText(`https://x.com/s/${CODE.slice(1)}`)).toBeNull();
  });

  it("returns null when there is no QR in the frame", () => {
    const blank = new Uint8ClampedArray(100 * 100 * 4).fill(255);
    expect(decodeImageData(blank, 100, 100)).toBeNull();
  });
});
