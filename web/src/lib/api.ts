import { useAuth } from "@clerk/react";
import { useCallback } from "react";
import { API_URL } from "@/config/app";
import { handle, safeFetch } from "./http";

export { ApiError } from "./http";

export type Api = {
  get<T>(path: string): Promise<T>;
  send<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T>;
  download(path: string, filename: string): Promise<void>;
  /** Fetches a private file (like a receipt photo) and returns an object URL for it. */
  blobUrl(path: string): Promise<string>;
};

/** Authenticated API client that attaches the Clerk session token. */
export function useApi(): Api {
  const { getToken } = useAuth();

  const authedFetch = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const token = await getToken();
      return safeFetch(`${API_URL}/api${path}`, {
        ...init,
        headers: {
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...init.headers,
        },
      });
    },
    [getToken],
  );

  return {
    get: useCallback(async <T,>(path: string) => handle<T>(await authedFetch(path)), [authedFetch]),
    send: useCallback(
      async <T,>(method: string, path: string, body?: unknown) =>
        handle<T>(await authedFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })),
      [authedFetch],
    ),
    download: useCallback(
      async (path: string, filename: string) => {
        const res = await authedFetch(path);
        if (!res.ok) await handle(res);
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      [authedFetch],
    ),
    blobUrl: useCallback(
      async (path: string) => {
        const res = await authedFetch(path);
        if (!res.ok) await handle(res);
        return URL.createObjectURL(await res.blob());
      },
      [authedFetch],
    ),
  } as Api;
}
