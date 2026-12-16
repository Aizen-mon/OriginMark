/** Product name in one place, so a rename is a one-line change. */
export const APP_NAME = "OriginMark";

export const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
export const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? "";
