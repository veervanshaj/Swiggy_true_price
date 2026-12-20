import { Router } from "express";
import { config } from "../config.js";
import {
  clearPkceCookie,
  readPkceCookie,
  writePkceCookie,
  writeSessionCookies
} from "../mcp/cookieSession.js";
import { clearLiveMcpCaches } from "../mcp/liveSwiggyMcpProvider.js";
import { swiggyOAuthManager } from "../mcp/oauthManager.js";

export const authRouter = Router();

authRouter.get("/swiggy/start", async (req, res) => {
  try {
    const { authorizeUrl, state, pkcePayload } = await swiggyOAuthManager.createAuthorizationUrl();
    writePkceCookie(req, res, pkcePayload);
    if (req.query.format === "json") {
      res.json({ authorizeUrl, state });
      return;
    }
    res.redirect(authorizeUrl);
  } catch (error) {
    res.status(502).json({
      error: error instanceof Error ? error.message : "Failed to initialize Swiggy OAuth 2.1 flow"
    });
  }
});

authRouter.get("/swiggy/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const err = typeof req.query.error === "string" ? req.query.error : "";

  const pkcePayload = readPkceCookie(req);
  clearPkceCookie(req, res);

  if (err) {
    res.redirect(`${config.frontendUrl}/?auth=error&reason=${encodeURIComponent(err)}`);
    return;
  }
  if (!code || !state) {
    res.status(400).json({ error: "Missing code or state parameter in OAuth callback." });
    return;
  }

  try {
    const tokens = await swiggyOAuthManager.exchangeAuthorizationCode(code, state, pkcePayload);
    writeSessionCookies(req, res, tokens);
    res.redirect(`${config.frontendUrl}/?auth=connected`);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Token exchange failed";
    res.redirect(`${config.frontendUrl}/?auth=error&reason=${encodeURIComponent(msg)}`);
  }
});

authRouter.post("/swiggy/logout", async (req, res) => {
  const session = swiggyOAuthManager.createRequestSession(req, res);
  if (session.isConnected()) {
    clearLiveMcpCaches(session.getScopeKey());
  }
  await session.logout();
  res.json({ ok: true });
});
