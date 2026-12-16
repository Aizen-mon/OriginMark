import { describe, expect, it } from "vitest";
import { extractCode, place, timeAgo } from "./format";
import { getDeviceId } from "./device";

describe("format helpers", () => {
  it("extracts a code from a scan URL or raw text", () => {
    expect(extractCode("https://verify.example.com/s/AbC.def.ghi?x=1")).toBe("AbC.def.ghi");
    expect(extractCode("  AbC.def.ghi ")).toBe("AbC.def.ghi");
  });
  it("formats places", () => {
    expect(place("Pune", "IN")).toBe("Pune, IN");
    expect(place(null, null)).toBe("Unknown location");
  });
  it("formats relative times", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    expect(timeAgo("2026-12-16T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-12-16T09:00:00Z", now)).toBe("3 hr ago");
    expect(timeAgo("2026-12-15T12:00:00Z", now)).toBe("1 day ago");
  });
});

describe("device id", () => {
  it("is created once and reused", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const id = getDeviceId(storage);
    expect(id).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(getDeviceId(storage)).toBe(id);
  });
});
