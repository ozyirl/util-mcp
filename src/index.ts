import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { isAuthorized, unauthorized } from "./auth";
import type { Env } from "./env";
import { modules } from "./modules";
import { json } from "./modules/types";

function buildServer(env: Env): McpServer {
  const server = new McpServer({ name: "utils-mcp", version: "0.1.0" });
  for (const m of modules) m.registerTools(server, env);
  return server;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/health") return json({ ok: true, modules: modules.map((m) => m.name) });

    if (url.pathname === "/mcp") {
      if (!isAuthorized(req, env)) return unauthorized();
      // Stateless: each request gets a fresh server. Serves both the 2026 and 2025 MCP protocol eras.
      return createMcpHandler(() => buildServer(env)).fetch(req);
    }

    for (const m of modules) {
      for (const r of m.routes ?? []) {
        if (r.path !== url.pathname || r.method !== req.method) continue;
        if (!r.public && !isAuthorized(req, env, true)) return unauthorized();
        try {
          return await r.handler(req, env, url);
        } catch (err) {
          console.error(`${m.name} ${r.path} failed:`, err);
          return json({ error: err instanceof Error ? err.message : String(err) }, 500);
        }
      }
    }

    return json({ error: "not found" }, 404);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(Promise.allSettled(modules.map((m) => m.scheduled?.(env, controller))));
  },
} satisfies ExportedHandler<Env>;
