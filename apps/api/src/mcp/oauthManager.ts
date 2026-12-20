import crypto from "crypto";
import type { Request, Response } from "express";
import { config } from "../config.js";
import {
  clearSessionCookies,
  deriveUserIsolationKey,
  readSessionTokensFromRequest,
  writeSessionCookies,
  type StoredOAuthTokens,
  type StoredPkcePayload
} from "./cookieSession.js";

export type OAuthTokenBundle = StoredOAuthTokens;

export interface TokenStatusInfo {
  connected: boolean;
  expiresAt?: number;
  expiresInSeconds?: number;
  tenantId?: string;
  userKey?: string;
}

export interface IOAuthTokenSession {
  getScopeKey(): string;
  isConnected(): boolean;
  getTokenStatus(): TokenStatusInfo;
  getValidAccessToken(forceRefresh?: boolean): Promise<string | null>;
  clearSession(): void;
  logout(): Promise<void>;
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function extractTenantId(accessToken: string): string | undefined {
  try {
    const parts = accessToken.split(".");
    if (parts.length === 3) {
      const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
        meta?: { tenant_id?: string };
      };
      return claims.meta?.tenant_id;
    }
  } catch {
    // Non-JWT token
  }
  return undefined;
}

/**
 * Stateless OAuth 2.1 + PKCE helper for Swiggy MCP.
 * User tokens are NEVER saved to disk or held in a global backend singleton —
 * they live solely inside chunked AES-256-GCM encrypted HttpOnly browser cookies.
 */
export class SwiggyOAuthManager {
  // App-level OAuth client identifier (NOT a user token)
  private cachedClientId: string | undefined = config.swiggyClientId || undefined;
  // Deduplicates concurrent refresh calls from the same user within a single Node process
  private inFlightRefreshes = new Map<string, Promise<OAuthTokenBundle | "REVOKED" | null>>();
  private discoveryCache: {
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint?: string;
    revocation_endpoint?: string;
  } | null = null;

  private async getOAuthMetadata() {
    if (this.discoveryCache) return this.discoveryCache;
    const base = config.swiggyAuthBaseUrl.replace(/\/+$/, "");
    try {
      const res = await fetch(`${base}/.well-known/oauth-authorization-server`, {
        signal: AbortSignal.timeout(4000)
      });
      if (res.ok) {
        const json = (await res.json()) as Record<string, string>;
        if (json.authorization_endpoint && json.token_endpoint) {
          this.discoveryCache = {
            authorization_endpoint: json.authorization_endpoint,
            token_endpoint: json.token_endpoint,
            registration_endpoint: json.registration_endpoint ?? `${base}/auth/register`,
            revocation_endpoint: json.revocation_endpoint ?? `${base}/auth/logout`
          };
          return this.discoveryCache;
        }
      }
    } catch {
      // Fallback to documented Swiggy MCP auth endpoints
    }

    this.discoveryCache = {
      authorization_endpoint: `${base}/auth/authorize`,
      token_endpoint: `${base}/auth/token`,
      registration_endpoint: `${base}/auth/register`,
      revocation_endpoint: `${base}/auth/logout`
    };
    return this.discoveryCache;
  }

  private async ensureClientId(): Promise<string> {
    if (this.cachedClientId) return this.cachedClientId;

    const meta = await this.getOAuthMetadata();
    const regEndpoint = meta.registration_endpoint ?? `${config.swiggyAuthBaseUrl}/auth/register`;
    const res = await fetch(regEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Swiggy TruePrice Prototype",
        redirect_uris: [config.swiggyRedirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "mcp:tools mcp:resources mcp:prompts"
      }),
      signal: AbortSignal.timeout(6000)
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Swiggy OAuth Dynamic Client Registration failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { client_id?: string };
    if (!data.client_id) {
      throw new Error("Dynamic Client Registration response missing client_id.");
    }
    this.cachedClientId = data.client_id;
    return data.client_id;
  }

  async createAuthorizationUrl(): Promise<{
    authorizeUrl: string;
    state: string;
    pkcePayload: StoredPkcePayload;
  }> {
    const clientId = await this.ensureClientId();
    const meta = await this.getOAuthMetadata();

    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(crypto.createHash("sha256").update(codeVerifier).digest());
    const state = base64Url(crypto.randomBytes(24));

    const pkcePayload: StoredPkcePayload = {
      state,
      codeVerifier,
      clientId,
      createdAt: Date.now()
    };

    const url = new URL(meta.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", config.swiggyRedirectUri);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("state", state);
    url.searchParams.set("scope", "mcp:tools mcp:resources mcp:prompts");

    return { authorizeUrl: url.toString(), state, pkcePayload };
  }

  async exchangeAuthorizationCode(
    code: string,
    state: string,
    pkcePayload: StoredPkcePayload | null
  ): Promise<OAuthTokenBundle> {
    if (!pkcePayload || pkcePayload.state !== state) {
      throw new Error("Invalid or expired OAuth state parameter.");
    }

    const meta = await this.getOAuthMetadata();
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: pkcePayload.codeVerifier,
      redirect_uri: config.swiggyRedirectUri,
      client_id: pkcePayload.clientId
    });

    const res = await fetch(meta.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(8000)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Swiggy OAuth token exchange failed (${res.status}): ${errText}`);
    }

    const tokenJson = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
    };

    const expiresInSec = tokenJson.expires_in ?? 5 * 24 * 3600;
    return {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresAt: Date.now() + expiresInSec * 1000,
      tokenType: tokenJson.token_type ?? "Bearer",
      scope: tokenJson.scope,
      clientId: pkcePayload.clientId
    };
  }

  async refreshTokenBundle(current: OAuthTokenBundle): Promise<OAuthTokenBundle | "REVOKED" | null> {
    if (!current.refreshToken) return null;

    const userKey = deriveUserIsolationKey(current);
    const existing = this.inFlightRefreshes.get(userKey);
    if (existing) return existing;

    const promise = (async (): Promise<OAuthTokenBundle | "REVOKED" | null> => {
      try {
        const meta = await this.getOAuthMetadata();
        const res = await fetch(meta.token_endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            grant_type: "refresh_token",
            refresh_token: current.refreshToken
          }),
          signal: AbortSignal.timeout(8000)
        });

        if (!res.ok) {
          if (res.status === 400 || res.status === 401 || res.status === 419) {
            return "REVOKED";
          }
          return null;
        }

        const tokenJson = (await res.json()) as {
          access_token: string;
          refresh_token?: string;
          expires_in?: number;
          token_type?: string;
          scope?: string;
        };

        return {
          accessToken: tokenJson.access_token,
          refreshToken: tokenJson.refresh_token ?? current.refreshToken,
          expiresAt: Date.now() + (tokenJson.expires_in ?? 30 * 24 * 3600) * 1000,
          tokenType: tokenJson.token_type ?? "Bearer",
          scope: tokenJson.scope ?? current.scope,
          clientId: current.clientId
        };
      } catch {
        return null;
      } finally {
        this.inFlightRefreshes.delete(userKey);
      }
    })();

    this.inFlightRefreshes.set(userKey, promise);
    return promise;
  }

  async revokeAccessToken(accessToken: string): Promise<void> {
    try {
      const meta = await this.getOAuthMetadata();
      const logoutUrl = meta.revocation_endpoint ?? `${config.swiggyAuthBaseUrl}/auth/logout`;
      await fetch(logoutUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        signal: AbortSignal.timeout(4000)
      });
    } catch {
      // Best-effort remote logout
    }
  }

  createRequestSession(req: Request, res: Response): IOAuthTokenSession {
    let tokens = readSessionTokensFromRequest(req);
    const initialUserKey = tokens ? deriveUserIsolationKey(tokens) : "anon";

    const getScopeKey = () => (tokens ? `u:${deriveUserIsolationKey(tokens)}` : `u:${initialUserKey}`);

    return {
      getScopeKey,
      isConnected: () => Boolean(tokens?.accessToken),
      getTokenStatus: (): TokenStatusInfo => {
        if (!tokens?.accessToken) return { connected: false };
        return {
          connected: true,
          expiresAt: tokens.expiresAt,
          expiresInSeconds: Math.max(0, Math.floor((tokens.expiresAt - Date.now()) / 1000)),
          tenantId: extractTenantId(tokens.accessToken),
          userKey: deriveUserIsolationKey(tokens)
        };
      },
      getValidAccessToken: async (forceRefresh = false): Promise<string | null> => {
        if (!tokens?.accessToken) return null;
        const secondsRemaining = (tokens.expiresAt - Date.now()) / 1000;
        if (!forceRefresh && secondsRemaining > 60) {
          return tokens.accessToken;
        }
        if (!tokens.refreshToken) {
          return forceRefresh ? null : tokens.accessToken;
        }

        const refreshed = await this.refreshTokenBundle(tokens);
        if (refreshed === "REVOKED") {
          tokens = null;
          clearSessionCookies(req, res);
          return null;
        }
        if (!refreshed) {
          return forceRefresh ? null : null;
        }
        tokens = refreshed;
        writeSessionCookies(req, res, refreshed);
        return refreshed.accessToken;
      },
      clearSession: () => {
        tokens = null;
        clearSessionCookies(req, res);
      },
      logout: async () => {
        const currentToken = tokens?.accessToken;
        tokens = null;
        clearSessionCookies(req, res);
        if (currentToken) {
          await this.revokeAccessToken(currentToken);
        }
      }
    };
  }
}

export const swiggyOAuthManager = new SwiggyOAuthManager();

/**
 * Empty fallback session when no Request/Response context is supplied (e.g. unit tests / Local MCP).
 */
export const emptyOAuthSession: IOAuthTokenSession = {
  getScopeKey: () => "local",
  isConnected: () => false,
  getTokenStatus: () => ({ connected: false }),
  getValidAccessToken: async () => null,
  clearSession: () => undefined,
  logout: async () => undefined
};
