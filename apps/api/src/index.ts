import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { swiggyOAuthManager } from "./mcp/oauthManager.js";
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
      if (req.path.startsWith("/api/")) {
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
