import { z } from "zod";
import type { Env } from "../../env";
import { kvGet } from "../../kv";
import { json, toolResult, type Module } from "../types";
import { finishLogin, getXUser, startLogin } from "./oauth";
import { syncBookmarks, type SyncResult } from "./sync";

interface Row {
  id: string;
  text: string;
  author_username: string | null;
  author_name: string | null;
  created_at: string | null;
  saved_at: string;
}

const postUrl = (r: { id: string; author_username: string | null }) =>
  `https://x.com/${r.author_username ?? "i"}/status/${r.id}`;

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

async function searchBookmarks(env: Env, query?: string, author?: string, limit = 20, offset = 0) {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (query) {
    where.push("(text LIKE ? ESCAPE '\\' OR author_username LIKE ? ESCAPE '\\' OR author_name LIKE ? ESCAPE '\\')");
    const q = `%${likeEscape(query)}%`;
    binds.push(q, q, q);
  }
  if (author) {
    where.push("author_username = ? COLLATE NOCASE");
    binds.push(author.replace(/^@/, ""));
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  // Newest sync first; within one sync, X's order (newest bookmark first) is insertion order.
  const rows = await env.DB.prepare(
    `SELECT id, text, author_username, author_name, created_at, saved_at
       FROM x_bookmarks ${clause}
      ORDER BY saved_at DESC, rowid ASC
      LIMIT ? OFFSET ?`,
  )
    .bind(...binds, limit, offset)
    .all<Row>();
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM x_bookmarks ${clause}`)
    .bind(...binds)
    .first<{ n: number }>();
  return {
    total: total?.n ?? 0,
    offset,
    results: rows.results.map((r) => ({ ...r, url: postUrl(r) })),
  };
}

export const xModule: Module = {
  name: "x",

  registerTools(server, env) {
    server.registerTool(
      "x_bookmarks_search",
      {
        title: "Search X bookmarks",
        description:
          "Search the user's saved X (Twitter) bookmarks stored in this server. Free: reads the local copy, " +
          "not the X API. Leave query empty to list the most recent bookmarks.",
        inputSchema: z.object({
          query: z.string().optional().describe("Text to look for in the post, author name, or @handle"),
          author: z.string().optional().describe("Exact @handle of the author, e.g. 'jack'"),
          limit: z.number().int().min(1).max(50).default(20),
          offset: z.number().int().min(0).default(0),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ query, author, limit, offset }) => toolResult(await searchBookmarks(env, query, author, limit, offset)),
    );

    server.registerTool(
      "x_bookmarks_get",
      {
        title: "Get one X bookmark",
        description: "Full stored data for one bookmarked post (entities, metrics, author), by post ID.",
        inputSchema: z.object({ id: z.string().describe("The post ID") }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ id }) => {
        const row = await env.DB.prepare("SELECT raw, saved_at FROM x_bookmarks WHERE id = ?")
          .bind(id)
          .first<{ raw: string; saved_at: string }>();
        if (!row) return toolResult({ error: `No bookmark with id ${id}` }, true);
        return toolResult({ ...JSON.parse(row.raw), saved_at: row.saved_at });
      },
    );

    server.registerTool(
      "x_bookmarks_sync",
      {
        title: "Sync X bookmarks now",
        description:
          "Fetch new bookmarks from the X API into this server. Runs automatically every 12 hours, so only call " +
          "this when the user asks for an immediate refresh. Costs X API credits for each new post fetched.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: false, openWorldHint: true, idempotentHint: true },
      },
      async () => {
        try {
          return toolResult(await syncBookmarks(env));
        } catch (err) {
          return toolResult({ error: err instanceof Error ? err.message : String(err) }, true);
        }
      },
    );

    server.registerTool(
      "x_bookmarks_status",
      {
        title: "X bookmarks status",
        description: "Which X account is connected, how many bookmarks are stored, and how the last sync went.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async () => {
        const [user, last, count] = await Promise.all([
          getXUser(env),
          kvGet<SyncResult>(env, "x:last_sync"),
          env.DB.prepare("SELECT COUNT(*) AS n FROM x_bookmarks").first<{ n: number }>(),
        ]);
        return toolResult({ connected: user ? `@${user.username}` : null, stored: count?.n ?? 0, lastSync: last });
      },
    );
  },

  routes: [
    { method: "GET", path: "/x/auth/login", handler: startLogin },
    { method: "GET", path: "/x/auth/callback", public: true, handler: finishLogin },
    {
      method: "GET",
      path: "/x/bookmarks/export",
      handler: async (_req, env) => {
        const rows = await env.DB.prepare("SELECT raw, saved_at FROM x_bookmarks ORDER BY saved_at DESC, rowid ASC").all<{
          raw: string;
          saved_at: string;
        }>();
        return json(rows.results.map((r) => ({ ...JSON.parse(r.raw), saved_at: r.saved_at })));
      },
    },
  ],

  async scheduled(env) {
    if (!(await getXUser(env))) return; // not connected yet; nothing to do
    try {
      const r = await syncBookmarks(env);
      console.log(`x bookmarks sync: +${r.added} in ${r.pages} page(s), ${r.stoppedBecause}`);
    } catch (err) {
      console.error("x bookmarks sync failed:", err);
    }
  },
};
