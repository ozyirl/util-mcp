import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { matchesMcpToken } from "./auth";
import type { Env } from "./env";

/** Every OAuth client gets this scope; the server has a single access level. */
export const MCP_SCOPE = "mcp";

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body{font:15px/1.5 system-ui,sans-serif;max-width:440px;margin:12vh auto;padding:0 20px;color:#111}
  h1{font-size:20px;margin:0 0 12px} p{margin:0 0 12px} .warn{background:#fff4e5;padding:8px 10px;border-radius:6px}
  label{display:block;font-weight:600;margin:16px 0 6px} input{width:100%;box-sizing:border-box;padding:8px;font:inherit}
  .row{display:flex;gap:8px;margin-top:16px} button{flex:1;padding:9px;font:inherit;cursor:pointer}
  button[value=approve]{background:#111;color:#fff;border:0;border-radius:6px} button[value=deny]{background:#fff;border:1px solid #bbb;border-radius:6px}
  .muted{color:#666;font-size:13px}
</style></head><body>${body}</body></html>`;

function consentPage(d: ConsentDescription, handle: string): string {
  const name = escape(d.clientName);
  const origin = d.clientDomain
    ? `Published by <strong>${escape(d.clientDomain)}</strong>.`
    : "This app registered itself, so its name isn't verified.";
  return page(
    `Allow ${name}?`,
    `<h1>Allow ${name} to use your utils MCP server?</h1>
<p>${origin} Access goes to <strong>${escape(d.redirectHost)}</strong>.</p>
${d.redirectIsLoopback ? `<p class="warn">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>` : ""}
<p class="muted">It will be able to call every tool on this server, including reading your X bookmarks.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <label for="key">Your MCP token</label>
  <input id="key" name="key" type="password" autocomplete="current-password" required autofocus>
  <div class="row"><button name="decision" value="deny" formnovalidate>Deny</button><button name="decision" value="approve">Allow</button></div>
</form>`,
  );
}

const html = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
    },
  });

const errorPage = (message: string, status = 400) =>
  html(page("Can't connect", `<h1>Can't connect</h1><p>${escape(message)}</p>`), status);

/** GET shows the approval page; POST checks the MCP token and finishes the OAuth flow. */
export async function handleAuthorize(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (req.method === "GET") {
      const request = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      consent.headers.set("Content-Type", "text/html; charset=utf-8");
      return new Response(consentPage(details, consent.handle), { headers: consent.headers });
    }

    if (req.method === "POST") {
      const form = await req.formData();
      const handle = String(form.get("handle") ?? "");
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(req, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      if (!matchesMcpToken(String(form.get("key") ?? ""), env)) {
        // The handle is still unused, so going back re-opens a working page.
        return errorPage("That token is wrong. Go back and try again.", 401);
      }
      const approved = await oauth.approveConsent(req, handle, { scope: [MCP_SCOPE] });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: "owner",
        metadata: { approvedAt: new Date().toISOString() },
        scope: approved.request.scope,
        props: { via: "oauth" },
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }

    return new Response("Method not allowed", { status: 405 });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError) return errorPage(error.description ?? "The sign-in request is invalid or expired. Start again from the app.");
    if (error instanceof CimdFetchError) return errorPage("This app couldn't be verified.");
    throw error;
  }
}
