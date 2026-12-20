import crypto from "crypto";
import { once } from "events";
import type { AddressInfo } from "net";
import express from "express";
import request from "supertest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../index.js";
import {
  buildClearSessionCookies,
  buildSessionSetCookies,
  deriveUserIsolationKey,
  readSessionTokensFromCookieHeader,
  type StoredOAuthTokens
} from "../mcp/cookieSession.js";
import { clearLiveMcpCaches, LiveSwiggyMcpProvider } from "../mcp/liveSwiggyMcpProvider.js";
import type { IOAuthTokenSession } from "../mcp/oauthManager.js";

function makeFakeJwt(claims: Record<string, unknown>): string {
  const hdr = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${hdr}.${body}.sig_${crypto.randomBytes(12).toString("base64url")}`;
}

function setCookiesToHeader(setCookies: string[]): string {
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

describe("Encrypted Chunked HttpOnly Cookie Sessions & Multi-User Isolation", () => {
  it("encrypts, compresses, and round-trips tokens cleanly without exposing plaintext", () => {
    const tokens: StoredOAuthTokens = {
      accessToken: makeFakeJwt({ sub: "user_alpha", meta: { tenant_id: "localhost" } }),
      refreshToken: JSON.stringify({ rt: "secret_refresh_value_123" }),
      expiresAt: Date.now() + 3600_000,
      tokenType: "Bearer",
      scope: "mcp:tools",
      clientId: "swiggy-mcp"
    };

    const setCookies = buildSessionSetCookies(tokens, true);
    const joined = setCookies.join("\n");
    expect(joined).toContain("HttpOnly");
    expect(joined).toContain("SameSite=Lax");
    expect(joined).toContain("Secure");
    expect(joined).not.toContain("secret_refresh_value_123");
    expect(joined).not.toContain(tokens.accessToken);

    for (const c of setCookies) {
      expect(Buffer.byteLength(c, "utf8")).toBeLessThan(4096);
    }

    const roundTripped = readSessionTokensFromCookieHeader(setCookiesToHeader(setCookies));
    expect(roundTripped).toEqual(tokens);
  });

  it("chunks >8 KB high-entropy tokens safely under the 4 KB per-cookie browser limit", () => {
    // High-entropy random payload that resists compression and forces multi-chunk splitting
    const hugeAccessToken = `${crypto.randomBytes(3600).toString("base64url")}`;
    const hugeRefreshToken = `${crypto.randomBytes(2400).toString("base64url")}`;
    const tokens: StoredOAuthTokens = {
      accessToken: hugeAccessToken,
      refreshToken: hugeRefreshToken,
      expiresAt: Date.now() + 3600_000,
      tokenType: "Bearer",
      clientId: "swiggy-mcp"
    };

    const setCookies = buildSessionSetCookies(tokens, false);
    const countCookie = setCookies.find((c) => c.startsWith("tp_swg.n="));
    const count = Number(countCookie?.split(";")[0].split("=")[1]);
    expect(count).toBeGreaterThanOrEqual(2);

    for (const c of setCookies) {
      expect(Buffer.byteLength(c, "utf8")).toBeLessThan(4096);
    }

    const parsed = readSessionTokensFromCookieHeader(setCookiesToHeader(setCookies));
    expect(parsed?.accessToken).toBe(hugeAccessToken);
    expect(parsed?.refreshToken).toBe(hugeRefreshToken);

    // Tampered chunk fails closed
    const tamperedHeader = setCookiesToHeader(setCookies).replace("tp_swg.0=v1.", "tp_swg.0=v1.X");
    expect(readSessionTokensFromCookieHeader(tamperedHeader)).toBeNull();

    // Clear emits Max-Age=0 for every chunk
    const cleared = buildClearSessionCookies(true);
    expect(cleared.every((c) => c.includes("Max-Age=0"))).toBe(true);
  });

  it("derives isolated stable user keys across token refreshes", () => {
    const a1: StoredOAuthTokens = {
      accessToken: makeFakeJwt({ sub: "user_a", jti: "1" }),
      expiresAt: Date.now() + 1000,
      tokenType: "Bearer",
      clientId: "swiggy-mcp"
    };
    const a2: StoredOAuthTokens = {
      accessToken: makeFakeJwt({ sub: "user_a", jti: "2" }),
      expiresAt: Date.now() + 2000,
      tokenType: "Bearer",
      clientId: "swiggy-mcp"
    };
    const b1: StoredOAuthTokens = {
      accessToken: makeFakeJwt({ sub: "user_b", jti: "1" }),
      expiresAt: Date.now() + 1000,
      tokenType: "Bearer",
      clientId: "swiggy-mcp"
    };

    expect(deriveUserIsolationKey(a1)).toBe(deriveUserIsolationKey(a2));
    expect(deriveUserIsolationKey(a1)).not.toBe(deriveUserIsolationKey(b1));
  });

  it("isolates /api/health per browser cookie and blocks cross-origin CSRF mutations", async () => {
    const app = createApp();
    const userTokens: StoredOAuthTokens = {
      accessToken: makeFakeJwt({ sub: "user_health_a", meta: { tenant_id: "tenant_a" } }),
      expiresAt: Date.now() + 3600_000,
      tokenType: "Bearer",
      clientId: "swiggy-mcp"
    };
    const cookieHeaderA = setCookiesToHeader(buildSessionSetCookies(userTokens, false));

    const resA = await request(app).get("/api/health").set("Cookie", cookieHeaderA);
    expect(resA.status).toBe(200);
    expect(resA.body.oauthConnected).toBe(true);
    expect(resA.body.tenantId).toBe("tenant_a");
    expect(resA.body.sessionStorageMode).toBe("ENCRYPTED_CHUNKED_HTTPONLY_COOKIES");

    const resB = await request(app).get("/api/health");
    expect(resB.status).toBe(200);
    expect(resB.body.oauthConnected).toBe(false);

    // Cross-origin POST blocked by CSRF Origin middleware
    const csrfRes = await request(app)
      .post("/api/auth/swiggy/logout")
      .set("Origin", "https://evil.example")
      .set("Cookie", cookieHeaderA);
    expect(csrfRes.status).toBe(403);
    expect(csrfRes.body.code).toBe("CSRF_BLOCKED");
  });

  describe("Per-User MCP Cache & Client Isolation", () => {
    let server: ReturnType<ReturnType<typeof express>["listen"]>;
    let baseUrl = "";
    const serverCalls: string[] = [];

    beforeAll(async () => {
      clearLiveMcpCaches();
      const mcpApp = express();
      mcpApp.use(express.json());
      mcpApp.post("/food", async (req, res) => {
        const auth = req.headers.authorization ?? "";
        const who = auth.includes("tok_user_a") ? "USER_A" : "USER_B";
        const srv = new McpServer({ name: "multi-user-test", version: "1.0.0" });
        srv.registerTool(
          "get_addresses",
          { description: "Return caller-specific address", inputSchema: { page: z.number().optional() } },
          async () => {
            serverCalls.push(who);
            return {
              content: [{ type: "text" as const, text: who }],
              structuredContent: {
                addresses: [{ id: `addr_${who}`, addressLine: `${who} Home` }],
                resolution: { defaultAddressId: `addr_${who}` },
                pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1, hasMore: false }
              }
            };
          }
        );
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => {
          void transport.close();
          void srv.close();
        });
        await srv.connect(transport);
        await transport.handleRequest(req, res, req.body);
      });

      server = mcpApp.listen(0);
      await once(server, "listening");
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      clearLiveMcpCaches();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("never leaks User A cached addresses to User B and scopes logout cache clearing", async () => {
      const makeSession = (key: string, token: string): IOAuthTokenSession => ({
        getScopeKey: () => `u:${key}`,
        isConnected: () => true,
        getTokenStatus: () => ({ connected: true, userKey: key }),
        getValidAccessToken: async () => token,
        clearSession: () => undefined,
        logout: async () => undefined
      });

      const providerA = new LiveSwiggyMcpProvider(undefined, makeSession("key_a", "tok_user_a"), undefined, {
        mode: "LIVE_MCP",
        foodUrl: `${baseUrl}/food`,
        dineoutUrl: `${baseUrl}/dineout`,
        useOAuth: true,
        politeDelayMs: 0
      });
      const providerB = new LiveSwiggyMcpProvider(undefined, makeSession("key_b", "tok_user_b"), undefined, {
        mode: "LIVE_MCP",
        foodUrl: `${baseUrl}/food`,
        dineoutUrl: `${baseUrl}/dineout`,
        useOAuth: true,
        politeDelayMs: 0
      });

      const addrA1 = await providerA.getAddresses(1);
      const addrB1 = await providerB.getAddresses(1);
      const addrA2 = await providerA.getAddresses(1); // Should hit A's cache!

      expect(addrA1.defaultAddressId).toBe("addr_USER_A");
      expect(addrB1.defaultAddressId).toBe("addr_USER_B");
      expect(addrA2.defaultAddressId).toBe("addr_USER_A");
      expect(serverCalls).toEqual(["USER_A", "USER_B"]);

      // Clearing User A's cache must NOT evict User B's cache
      clearLiveMcpCaches("u:key_a");
      const addrB2 = await providerB.getAddresses(1);
      const addrA3 = await providerA.getAddresses(1);
      expect(addrB2.defaultAddressId).toBe("addr_USER_B");
      expect(addrA3.defaultAddressId).toBe("addr_USER_A");
      expect(serverCalls).toEqual(["USER_A", "USER_B", "USER_A"]);
    });
  });
});
