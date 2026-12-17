import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  DB: D1Database;
  /** KV namespace the OAuth provider uses for clients, grants and tokens (stored hashed). */
  OAUTH_KV: KVNamespace;
  /** Injected by OAuthProvider into non-API handlers. */
  OAUTH_PROVIDER: OAuthHelpers;
  /** Public origin of this Worker, e.g. https://utils-mcp.ozyftw17.workers.dev */
  PUBLIC_URL: string;
  /** Shared secret header-based agents send as `Authorization: Bearer <MCP_TOKEN>`. Also the password on the OAuth approval page. */
  MCP_TOKEN: string;
  X_CLIENT_ID: string;
  /** Optional: only set for a "confidential" X app (Web App / Automated App). */
  X_CLIENT_SECRET?: string;
}
