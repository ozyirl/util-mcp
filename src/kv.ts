import type { Env } from "./env";

export async function kvGet<T>(env: Env, key: string): Promise<T | null> {
  const row = await env.DB.prepare("SELECT value FROM kv WHERE key = ?").bind(key).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : null;
}

export async function kvSet(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  )
    .bind(key, JSON.stringify(value))
    .run();
}

export async function kvDelete(env: Env, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM kv WHERE key = ?").bind(key).run();
}

/**
 * Best-effort mutex so two runs (cron + a manual tool call) never use the same
 * X refresh token at once. X rotates refresh tokens, so a race would lock us out.
 * Returns a release function, or null if someone else holds a fresh lock.
 */
export async function acquireLock(env: Env, name: string, ttlMs: number): Promise<(() => Promise<void>) | null> {
  const key = `lock:${name}`;
  const now = Date.now();
  const res = await env.DB.prepare(
    `INSERT INTO kv (key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value
     WHERE CAST(kv.value AS INTEGER) < ?3`,
  )
    .bind(key, String(now), now - ttlMs)
    .run();
  if (res.meta.changes === 0) return null;
  return async () => {
    await env.DB.prepare("DELETE FROM kv WHERE key = ? AND value = ?").bind(key, String(now)).run();
  };
}
