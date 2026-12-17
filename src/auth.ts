import type { Env } from "./env";

const enc = new TextEncoder();

function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.byteLength !== y.byteLength) return false;
  return crypto.subtle.timingSafeEqual(x, y);
}

/** True when `candidate` is the static MCP_TOKEN. Fails closed if the secret was never set. */
export function matchesMcpToken(candidate: string | null | undefined, env: Env): boolean {
  return !!env.MCP_TOKEN && !!candidate && safeEqual(candidate, env.MCP_TOKEN);
}

/**
 * For the non-MCP routes (X sign-in, export). Accepts `Authorization: Bearer <token>`,
 * or `?key=<token>` when allowed, because a browser link can't set headers.
 */
export function isAuthorized(req: Request, env: Env, allowQueryKey = false): boolean {
  const header = req.headers.get("Authorization") ?? "";
  if (header.startsWith("Bearer ") && matchesMcpToken(header.slice(7).trim(), env)) return true;
  return allowQueryKey && matchesMcpToken(new URL(req.url).searchParams.get("key"), env);
}

export function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="utils-mcp"' },
  });
}
