/**
 * Cloudflare Pages Function: forwards every /api request from the website to the
 * OriginMark API (for example on Render), so the browser only talks to one origin.
 *
 * It adds what the API can't see on its own when it runs outside Cloudflare:
 * the visitor's IP and approximate location (city, region, country, lat/lng),
 * plus a shared secret so the API can refuse requests that skip this proxy.
 *
 * Settings (Cloudflare Pages > Settings > Variables and Secrets):
 *   API_ORIGIN         the API's address, e.g. https://originmark-api.onrender.com
 *   EDGE_PROXY_SECRET  the same value as EDGE_PROXY_SECRET on the API (keep it secret)
 */

interface Env {
  API_ORIGIN?: string;
  EDGE_PROXY_SECRET?: string;
}

/** The parts of Cloudflare's request.cf object used here. */
interface CfGeo {
  city?: string;
  region?: string;
  country?: string;
  latitude?: string;
  longitude?: string;
}

interface Context {
  request: Request & { cf?: CfGeo };
  env: Env;
}

const json = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export async function onRequest({ request, env }: Context): Promise<Response> {
  const origin = (env.API_ORIGIN ?? "").replace(/\/+$/, "");
  if (!origin || !env.EDGE_PROXY_SECRET) {
    return json(503, "proxy_not_configured", "The service isn't set up yet. Please try again later.");
  }

  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, origin);

  const headers = new Headers(request.headers);
  // Drop anything a visitor could use to pretend to be the proxy.
  for (const name of [...headers.keys()]) {
    if (name.startsWith("x-edge-")) headers.delete(name);
  }
  headers.delete("host");
  headers.set("x-edge-secret", env.EDGE_PROXY_SECRET);
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("x-edge-client-ip", ip);

  // Header values must be plain ASCII; city names like "Bengaluru" are, but some aren't.
  const cf = request.cf ?? {};
  const geo: [string, string | undefined][] = [
    ["x-edge-city", cf.city],
    ["x-edge-region", cf.region],
    ["x-edge-country", cf.country],
    ["x-edge-lat", cf.latitude],
    ["x-edge-lng", cf.longitude],
  ];
  for (const [name, value] of geo) {
    if (value) headers.set(name, encodeURIComponent(value));
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  try {
    const res = await fetch(target.toString(), {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: "manual",
    });
    return new Response(res.body, res);
  } catch {
    return json(502, "upstream_unreachable", "The service is starting up or busy. Please try again in a minute.");
  }
}
