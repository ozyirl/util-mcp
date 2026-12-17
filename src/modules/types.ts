import type { McpServer } from "@modelcontextprotocol/server";
import type { Env } from "../env";

export interface Route {
  method: "GET" | "POST";
  path: string;
  /** Public routes skip the MCP_TOKEN check (e.g. OAuth callbacks protected by `state`). */
  public?: boolean;
  handler: (req: Request, env: Env, url: URL) => Promise<Response>;
}

/** A self-contained group of tools. Add a module, list it in src/modules/index.ts, done. */
export interface Module {
  name: string;
  registerTools(server: McpServer, env: Env): void;
  routes?: Route[];
  scheduled?(env: Env, controller: ScheduledController): Promise<void>;
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Tool results as pretty JSON text, which every MCP client can read. */
export function toolResult(data: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    isError,
  };
}
