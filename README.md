# utils-mcp

A personal MCP server on Cloudflare Workers that all your agents share.
Each group of tools is a **module** in `src/modules/`. The first module is X bookmarks.

## Tools

| Tool | What it does | Costs X credits? |
|---|---|---|
| `x_bookmarks_search` | Search or list stored bookmarks by text or @handle | No (reads D1) |
| `x_bookmarks_get` | Full stored data for one bookmarked post | No |
| `x_bookmarks_status` | Connected account, number stored, last sync result | No |
| `x_bookmarks_sync` | Fetch new bookmarks now (also runs every 12 h by cron) | Yes, only for new posts |

## Deploy

```sh
npm install
npx wrangler login
npx wrangler d1 create utils-mcp          # paste the database_id into wrangler.toml
npm run db:migrate
openssl rand -hex 32 | npx wrangler secret put MCP_TOKEN    # save this value, agents need it
npx wrangler secret put X_CLIENT_ID
npx wrangler secret put X_CLIENT_SECRET   # skip if your X app is a public "Native App"
npm run deploy
```

### Connect X (once)

1. In the X Developer Console, open your app's **User authentication settings**, turn on OAuth 2.0, and add this callback URL:
   `https://utils-mcp.<your-subdomain>.workers.dev/x/auth/callback`
2. Open `https://utils-mcp.<your-subdomain>.workers.dev/x/auth/login?key=<MCP_TOKEN>` in a browser and approve.
3. Ask any agent to run `x_bookmarks_sync` once to backfill (up to X's limit of about 800 recent bookmarks).

## Connect an agent

Endpoint: `https://utils-mcp.<your-subdomain>.workers.dev/mcp`, sent with the header `Authorization: Bearer <MCP_TOKEN>`.

**Claude Code**
```sh
claude mcp add --transport http --scope user utils https://utils-mcp.<sub>.workers.dev/mcp \
  --header "Authorization: Bearer <MCP_TOKEN>"
```

**Most other clients** (JSON config with `url` and `headers`)
```json
{ "mcpServers": { "utils": {
    "url": "https://utils-mcp.<sub>.workers.dev/mcp",
    "headers": { "Authorization": "Bearer <MCP_TOKEN>" }
} } }
```

**OpenAI Responses API**
```json
{ "type": "mcp", "server_label": "utils", "server_url": "https://utils-mcp.<sub>.workers.dev/mcp",
  "headers": { "Authorization": "Bearer <MCP_TOKEN>" }, "require_approval": "never" }
```

The server is stateless and answers both the 2026-07-28 MCP protocol and older 2025 clients.

**OAuth clients** (ChatGPT app, or any client without a header option): give the client just the URL above.
It discovers the OAuth server on its own, registering with CIMD or DCR. When you connect, an approval page on this
Worker asks for your `MCP_TOKEN` once, and the client then gets its own revocable token. Header-based agents keep
using `MCP_TOKEN` directly; both paths are checked by the same OAuth provider (`resolveExternalToken`).
Setting up OAuth needs a KV namespace bound as `OAUTH_KV` (`npx wrangler kv namespace create OAUTH_KV`) and `PUBLIC_URL` in `wrangler.toml`.

## Add a module

1. Create `src/modules/<name>/index.ts` that exports a `Module` (see `src/modules/types.ts`):
   `registerTools(server, env)`, plus optional `routes` and `scheduled`.
2. Add it to the list in `src/modules/index.ts`.
3. If it needs tables, add `migrations/000N_<name>.sql` and run `npm run db:migrate`.

## Local dev

```sh
cp .dev.vars.example .dev.vars   # fill in values
npm run db:migrate:local
npm run dev                      # http://localhost:8787/mcp
```
