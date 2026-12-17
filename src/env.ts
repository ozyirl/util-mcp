export interface Env {
  DB: D1Database;
  /** Shared secret every agent sends as `Authorization: Bearer <MCP_TOKEN>`. */
  MCP_TOKEN: string;
  X_CLIENT_ID: string;
  /** Optional: only set for a "confidential" X app (Web App / Automated App). */
  X_CLIENT_SECRET?: string;
}
