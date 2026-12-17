import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { isAuthorized, matchesMcpToken, unauthorized } from "./auth";
import { handleAuthorize, MCP_SCOPE } from "./consent";
import type { Env } from "./env";
import { modules } from "./modules";
import { json } from "./modules/types";

function buildServer(env: Env): McpServer {
  const server = new McpServer({ name: "utils-mcp", version: "0.2.0" });
  for (const m of modules) m.registerTools(server, env);
  return server;
}

/** /mcp: reached only after the provider accepted an OAuth token or the static MCP_TOKEN. */
const mcpHandler = {
  async fetch(req: Request, env: Env) {
    // Stateless: each request gets a fresh server. Serves both the 2026 and 2025 MCP protocol eras.
    return createMcpHandler(() => buildServer(env)).fetch(req);
  },
};

/** Everything that isn't /mcp or an OAuth endpoint the provider serves itself. */
const defaultHandler = {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);

    if (url.pathname === "/health") return json({ ok: true });
    if (url.pathname === "/authorize") return handleAuthorize(req, env);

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
};

// The provider's options depend on PUBLIC_URL, so build it on first request (once per isolate).
let provider: OAuthProvider<Env> | undefined;
function getProvider(env: Env): OAuthProvider<Env> {
  if (provider) return provider;
  const origin = env.PUBLIC_URL.replace(/\/+$/, "");
  const resource = `${origin}/mcp`;
  provider = new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpHandler,
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register", // DCR
    clientIdMetadataDocumentEnabled: true, // CIMD (needs the global_fetch_strictly_public flag)
    scopesSupported: [MCP_SCOPE, "offline_access"],
    requiredScopes: [MCP_SCOPE],
    resourceMetadata: { resource, authorization_servers: [origin], resource_name: "utils MCP" },
    // Header-based agents (Claude Code, the claude.ai API-key connector, Hermes, the OpenAI API)
    // keep using the static MCP_TOKEN. It's this server's own key, not an upstream one.
    resolveExternalToken: async ({ token, env }) =>
      matchesMcpToken(token, env) ? { props: { via: "static-token" }, audience: resource } : null,
  });
  return provider;
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return getProvider(env).fetch(req, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(Promise.allSettled(modules.map((m) => m.scheduled?.(env, controller))));
  },
} satisfies ExportedHandler<Env>;
