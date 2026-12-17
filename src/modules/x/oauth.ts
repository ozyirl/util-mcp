import type { Env } from "../../env";
import { kvDelete, kvGet, kvSet } from "../../kv";

const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
const TOKEN_URL = "https://api.x.com/2/oauth2/token";
const SCOPES = "tweet.read users.read bookmark.read offline.access";
const PKCE_TTL_MS = 10 * 60 * 1000;

interface StoredTokens {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch ms
  scope?: string;
}

export interface XUser {
  id: string;
  username: string;
  name: string;
}

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const randomString = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

function tokenHeaders(env: Env): HeadersInit {
  const h: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (env.X_CLIENT_SECRET) h.Authorization = `Basic ${btoa(`${env.X_CLIENT_ID}:${env.X_CLIENT_SECRET}`)}`;
  return h;
}

async function requestTokens(env: Env, params: Record<string, string>): Promise<StoredTokens> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: tokenHeaders(env),
    body: new URLSearchParams({ ...params, client_id: env.X_CLIENT_ID }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof body.access_token !== "string") {
    throw new Error(`X token request failed (${res.status}): ${JSON.stringify(body)}`);
  }
  return {
    access_token: body.access_token,
    refresh_token: String(body.refresh_token ?? params.refresh_token ?? ""),
    expires_at: Date.now() + Number(body.expires_in ?? 7200) * 1000,
    scope: typeof body.scope === "string" ? body.scope : undefined,
  };
}

/** GET /x/auth/login?key=MCP_TOKEN : sends you to X to approve access. */
export async function startLogin(_req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.X_CLIENT_ID) return new Response("X_CLIENT_ID is not set", { status: 500 });
  await env.DB.prepare("DELETE FROM kv WHERE key LIKE 'x:pkce:%'").run();
  const verifier = randomString(48);
  const state = randomString(24);
  await kvSet(env, `x:pkce:${state}`, { verifier, created: Date.now() });

  const auth = new URL(AUTHORIZE_URL);
  auth.search = new URLSearchParams({
    response_type: "code",
    client_id: env.X_CLIENT_ID,
    redirect_uri: `${url.origin}/x/auth/callback`,
    scope: SCOPES,
    state,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: "S256",
  }).toString();
  return Response.redirect(auth.toString(), 302);
}

/** GET /x/auth/callback : X redirects here; protected by the one-time `state`. */
export async function finishLogin(_req: Request, env: Env, url: URL): Promise<Response> {
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (error) return new Response(`X returned an error: ${error}`, { status: 400 });

  const pkce = state ? await kvGet<{ verifier: string; created: number }>(env, `x:pkce:${state}`) : null;
  if (state) await kvDelete(env, `x:pkce:${state}`);
  if (!pkce || !code || Date.now() - pkce.created > PKCE_TTL_MS) {
    return new Response("Sign-in link expired or invalid. Start again at /x/auth/login.", { status: 400 });
  }

  const tokens = await requestTokens(env, {
    grant_type: "authorization_code",
    code,
    redirect_uri: `${url.origin}/x/auth/callback`,
    code_verifier: pkce.verifier,
  });
  await kvSet(env, "x:tokens", tokens);

  const me = await fetch("https://api.x.com/2/users/me", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const meBody = (await me.json().catch(() => ({}))) as { data?: XUser };
  if (meBody.data) await kvSet(env, "x:user", meBody.data);

  const who = meBody.data ? `@${meBody.data.username}` : "your account";
  return new Response(`Connected ${who}. You can close this tab.`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** Returns a valid access token, refreshing (and storing the rotated refresh token) when needed. */
export async function getAccessToken(env: Env, forceRefresh = false): Promise<string> {
  const tokens = await kvGet<StoredTokens>(env, "x:tokens");
  if (!tokens) throw new Error("X is not connected. Open /x/auth/login?key=<MCP_TOKEN> in a browser.");
  if (!forceRefresh && tokens.expires_at - Date.now() > 5 * 60 * 1000) return tokens.access_token;
  if (!tokens.refresh_token) throw new Error("No X refresh token stored. Sign in again at /x/auth/login.");

  const fresh = await requestTokens(env, { grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  await kvSet(env, "x:tokens", fresh);
  return fresh.access_token;
}

export async function getXUser(env: Env): Promise<XUser | null> {
  return kvGet<XUser>(env, "x:user");
}
