import type { Env } from "../../env";
import { acquireLock, kvSet } from "../../kv";
import { xGet } from "./client";
import { getXUser, type XUser } from "./oauth";

interface Post {
  id: string;
  text: string;
  author_id?: string;
  created_at?: string;
  note_tweet?: { text: string };
  [k: string]: unknown;
}

interface BookmarksPage {
  data?: Post[];
  includes?: { users?: XUser[] };
  meta?: { next_token?: string; result_count?: number };
}

export interface SyncResult {
  at: string;
  added: number;
  pages: number;
  stoppedBecause: "caught_up" | "no_more_pages" | "page_cap" | "empty";
  error?: string;
}

// X only returns your most recent ~800 bookmarks, so 10 pages of 100 covers everything.
const MAX_PAGES = 10;

/**
 * Pull bookmarks newest-first and stop at the first page that contains one we
 * already have. X bills per post returned, so incremental runs use a small
 * first page (20) and only widen to 100 if everything on it was new.
 */
export async function syncBookmarks(env: Env): Promise<SyncResult> {
  const release = await acquireLock(env, "x_sync", 5 * 60 * 1000);
  if (!release) throw new Error("A bookmark sync is already running. Try again in a few minutes.");
  const at = new Date().toISOString();
  try {
    const user = await getXUser(env);
    if (!user) throw new Error("X is not connected. Open /x/auth/login?key=<MCP_TOKEN> in a browser.");

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM x_bookmarks").first<{ n: number }>();
    let pageSize = (count?.n ?? 0) === 0 ? 100 : 20;
    let nextToken: string | undefined;
    let added = 0;
    let pages = 0;
    let stoppedBecause: SyncResult["stoppedBecause"] = "no_more_pages";

    while (true) {
      const params: Record<string, string> = {
        max_results: String(pageSize),
        "tweet.fields": "created_at,author_id,entities,public_metrics,note_tweet",
        expansions: "author_id",
        "user.fields": "username,name",
      };
      if (nextToken) params.pagination_token = nextToken;

      const page = await xGet<BookmarksPage>(env, `/users/${user.id}/bookmarks`, params);
      pages++;
      const posts = page.data ?? [];
      if (posts.length === 0) {
        stoppedBecause = pages === 1 ? "empty" : "no_more_pages";
        break;
      }

      const ids = posts.map((p) => p.id);
      const existing = await env.DB.prepare(
        `SELECT id FROM x_bookmarks WHERE id IN (${ids.map(() => "?").join(",")})`,
      )
        .bind(...ids)
        .all<{ id: string }>();
      const known = new Set(existing.results.map((r) => r.id));
      const users = new Map((page.includes?.users ?? []).map((u) => [u.id, u]));
      const fresh = posts.filter((p) => !known.has(p.id));

      if (fresh.length) {
        const insert = env.DB.prepare(
          `INSERT OR IGNORE INTO x_bookmarks
             (id, text, author_id, author_username, author_name, created_at, saved_at, raw)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        await env.DB.batch(
          fresh.map((p) => {
            const author = p.author_id ? users.get(p.author_id) : undefined;
            return insert.bind(
              p.id,
              p.note_tweet?.text ?? p.text,
              p.author_id ?? null,
              author?.username ?? null,
              author?.name ?? null,
              p.created_at ?? null,
              at,
              JSON.stringify({ ...p, author }),
            );
          }),
        );
        added += fresh.length;
      }

      if (known.size > 0) {
        stoppedBecause = "caught_up";
        break;
      }
      nextToken = page.meta?.next_token;
      if (!nextToken) break;
      if (pages >= MAX_PAGES) {
        stoppedBecause = "page_cap";
        break;
      }
      pageSize = 100;
    }

    const result: SyncResult = { at, added, pages, stoppedBecause };
    await kvSet(env, "x:last_sync", result);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await kvSet(env, "x:last_sync", { at, added: 0, pages: 0, stoppedBecause: "empty", error: message });
    throw err;
  } finally {
    await release();
  }
}
