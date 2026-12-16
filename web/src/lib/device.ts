const KEY = "om_device_id";

/**
 * A random ID kept in this browser so a shopper's own repeat scans aren't
 * flagged as duplicates. It identifies a browser, not a person.
 */
export function getDeviceId(storage: Pick<Storage, "getItem" | "setItem"> = localStorage): string {
  const existing = storage.getItem(KEY);
  if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  storage.setItem(KEY, id);
  return id;
}
