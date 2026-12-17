import type { Env } from "./env";

const enc = new TextEncoder();

function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.byteLength !== y.byteLength) return false;
  return crypto.subtle.timingSafeEqual(x, y);
}

/**
 * MCP clients send `Authorization: Bearer <token>`. Browser-only routes (like the
 * X sign-in link) may pass `?key=<token>` instead, because a link can't set headers.
 */
export function isAuthorized(req: Request, env: Env, allowQueryKey = false): boolean {
  if (!env.MCP_TOKEN) return false; // fail closed if the secret was never set
  const header = req.headers.get("Authorization") ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (bearer && safeEqual(bearer, env.MCP_TOKEN)) return true;
  if (allowQueryKey) {
    const key = new URL(req.url).searchParams.get("key");
    if (key && safeEqual(key, env.MCP_TOKEN)) return true;
  }
  return false;
}

export function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="utils-mcp"' },
  });
}
