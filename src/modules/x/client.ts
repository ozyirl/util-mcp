import type { Env } from "../../env";
import { getAccessToken } from "./oauth";

const API = "https://api.x.com/2";

export class XApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    public resetAt?: string,
  ) {
    super(`X API ${status}: ${JSON.stringify(body)}${resetAt ? ` (rate limit resets ${resetAt})` : ""}`);
  }
}

/** GET an X API v2 path with user-context auth. Retries once with a refreshed token on 401. */
export async function xGet<T>(env: Env, path: string, params: Record<string, string> = {}): Promise<T> {
  const url = `${API}${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken(env, attempt > 0);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401 && attempt === 0) continue;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reset = res.headers.get("x-rate-limit-reset");
      throw new XApiError(res.status, body, reset ? new Date(Number(reset) * 1000).toISOString() : undefined);
    }
    return body as T;
  }
  throw new Error("unreachable");
}
