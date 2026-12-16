import jsQR from "jsqr";
import { extractCode } from "./format";

const CODE_RE = /^[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{86}$/;

/**
 * Turns whatever a QR contains into an OriginMark code, or null if it isn't one.
 * We only ever navigate inside this app, never to a URL taken from a QR, so a
 * malicious QR can't send the shopper to a look-alike site.
 */
export function codeFromQrText(text: string): string | null {
  const code = extractCode(text);
  return CODE_RE.test(code) ? code : null;
}

export function decodeImageData(data: Uint8ClampedArray, width: number, height: number): string | null {
  return jsQR(data, width, height, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

type DetectorCtor = {
  new (opts: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

/** Uses the browser's built-in BarcodeDetector where available (Chrome/Android), else jsQR. */
async function nativeDetector(): Promise<NativeDetector | null> {
  const Ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const formats = (await Ctor.getSupportedFormats?.()) ?? [];
    return formats.includes("qr_code") ? new Ctor({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

export type QrReader = (source: HTMLVideoElement | ImageBitmap | HTMLImageElement) => Promise<string | null>;

/** Creates a reader that decodes a QR from a video frame or an image. */
export async function createQrReader(maxSide = 800): Promise<QrReader> {
  const native = await nativeDetector();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;

  return async (source) => {
    if (native) {
      try {
        const found = await native.detect(source);
        if (found[0]?.rawValue) return found[0].rawValue;
      } catch {
        /* fall through to jsQR */
      }
    }
    const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (!w || !h) return null;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return decodeImageData(img.data, img.width, img.height);
  };
}

/** Reads a QR from a photo, trying a couple of sizes since phone photos are large. */
export async function readQrFromFile(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const side of [1200, 2000, 700]) {
      const text = await (await createQrReader(side))(bitmap);
      if (text) return text;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
