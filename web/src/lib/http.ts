import { API_URL } from "@/config/app";

/** Shared fetch helpers. Kept free of Clerk so the public scan page stays small. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const NETWORK_ERROR = "Can't reach OriginMark right now. Check your internet connection and try again.";

/** Messages for failures the server didn't explain (or explained in developer terms). */
export function friendlyMessage(status: number, message: string | undefined, code: string | undefined): string {
  if (code === "internal" || (!message && status >= 500)) return "Something went wrong on our side. Please try again in a minute.";
  if (status === 502 || status === 503 || status === 504) return message ?? "The service is busy right now. Please try again in a minute.";
  if (code === "rate_limited") return "You're going a little fast. Wait a minute and try again.";
  if (code === "too_large") return "That file is too large. Split it into smaller files and try again.";
  if (code === "bad_json") return "Something went wrong sending that. Please reload the page and try again.";
  if (status === 404 && (!message || message === "Route not found")) return "We couldn't find that. It may have been removed.";
  return message ?? `Request failed (${status})`;
}

export async function handle<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let message: string | undefined;
  let code: string | undefined;
  try {
    const body = await res.json();
    message = body?.error?.message;
    code = body?.error?.code;
  } catch {
    /* non-JSON error, e.g. from a proxy */
  }
  throw new ApiError(res.status, friendlyMessage(res.status, message, code), code);
}

/** fetch() that turns a dropped connection into a readable ApiError. */
export async function safeFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new ApiError(0, NETWORK_ERROR, "network");
  }
}

/** Unauthenticated calls from the public scan page. */
export async function publicPost<T>(path: string, body: unknown): Promise<T> {
  const res = await safeFetch(`${API_URL}/api/public${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handle<T>(res);
}

