import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { swiggyOAuthManager } from "./mcp/oauthManager.js";
import { createTruePriceMcpServer } from "./mcp/truePriceMcpServer.js";
import { isLocalMcpServerAvailable } from "./orchestrator/truePriceOrchestrator.js";
import { authRouter } from "./routes/authRoutes.js";
import { truePriceRouter } from "./routes/truePriceRoutes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_ORIGINS = new Set([
  config.frontendUrl,
  "http://localhost:5173",
  "http://127.0.0.1:5173"
]);

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);

  const isTruePriceMcpEnabled = () =>
    (process.env.ENABLE_TRUEPRICE_MCP ?? (config.enableTruePriceMcp ? "true" : "false")).toLowerCase() !== "false";

  // Isolated, stateless, zero-cookie TruePrice Math Engine MCP endpoint (toggle via ENABLE_TRUEPRICE_MCP)
  const mcpCors = cors({
    origin: "*",
    methods: ["POST", "GET", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Accept", "Mcp-Session-Id", "MCP-Protocol-Version"]
  });
  app.options("/mcp", mcpCors);
  app.post("/mcp", mcpCors, express.json({ limit: "2mb" }), async (req, res) => {
    if (!isTruePriceMcpEnabled()) {
      res.status(404).json({ error: "TruePrice MCP endpoint is disabled (ENABLE_TRUEPRICE_MCP=false)." });
      return;
    }
    const server = createTruePriceMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : "Internal TruePrice MCP error"
          },
          id: null
        });
      }
    }
  });
  app.all("/mcp", mcpCors, (_req, res) => {
    if (!isTruePriceMcpEnabled()) {
      res.status(404).json({ error: "TruePrice MCP endpoint is disabled (ENABLE_TRUEPRICE_MCP=false)." });
      return;
    }
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Stateless Streamable HTTP MCP accepts POST /mcp only." },
      id: null
    });
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || ALLOWED_ORIGINS.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true
    })
  );
  app.use(express.json({ limit: "1mb" }));

  // CSRF defense-in-depth for cookie-authenticated state-changing requests
  app.use((req, res, next) => {
    const isMutation = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
    if (!isMutation) {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }
    if (ALLOWED_ORIGINS.has(origin)) {
      next();
      return;
    }
    try {
      const originHost = new URL(origin).host;
      if (req.headers.host && originHost === req.headers.host) {
        next();
        return;
      }
    } catch {
      // Malformed origin rejected below
    }
    res.status(403).json({ error: "Cross-origin state-changing request blocked.", code: "CSRF_BLOCKED" });
  });

  app.get("/api/health", async (req, res) => {
    const tokenStatus = swiggyOAuthManager.createRequestSession(req, res).getTokenStatus();
    const localMcpConnected = await isLocalMcpServerAvailable();
    res.json({
      ok: true,
      oauthConnected: tokenStatus.connected,
      tokenExpiresInSeconds: tokenStatus.expiresInSeconds,
      tenantId: tokenStatus.tenantId,
      localMcpConnected,
      geminiConfigured: Boolean(config.geminiApiKey),
      sessionStorageMode: "ENCRYPTED_CHUNKED_HTTPONLY_COOKIES",
      truePriceMcpEnabled: isTruePriceMcpEnabled(),
      truePriceMcpEndpoint: isTruePriceMcpEnabled() ? "/mcp" : null,
      servers: {
        food: config.swiggyFoodMcpUrl,
        dineout: config.swiggyDineoutMcpUrl,
        localFood: config.localFoodMcpUrl,
        localDineout: config.localDineoutMcpUrl
      }
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api", truePriceRouter);

  // Serve built React SPA when deployed as a single service (e.g., Cloud Run)
  const webDistCandidates = [
    path.resolve(__dirname, "../../web/dist"),
    path.resolve(process.cwd(), "apps/web/dist")
  ];
  const webDistDir = webDistCandidates.find((p) => fs.existsSync(path.join(p, "index.html")));
  if (webDistDir) {
    app.use(express.static(webDistDir, { index: false }));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path === "/mcp") {
        next();
        return;
      }
      res.sendFile(path.join(webDistDir, "index.html"));
    });
  }

  return app;
}

const isMainModule =
  process.argv[1] &&
  import.meta.url.toLowerCase().endsWith(process.argv[1].replace(/\\/g, "/").toLowerCase());

if (isMainModule) {
  const app = createApp();
  app.listen(config.port, "0.0.0.0", () => {
    console.log(`Swiggy TruePrice listening on http://0.0.0.0:${config.port}`);
  });
}
