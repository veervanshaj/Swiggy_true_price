import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createDineoutMcpServer, createFoodMcpServer } from "./servers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

export function createLocalMcpApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  const mountMcp = (routePath: string, factory: () => McpServer) => {
    app.post(routePath, async (req, res) => {
      const server = factory();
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
              message: err instanceof Error ? err.message : "Internal MCP server error"
            },
            id: null
          });
        }
      }
    });
  };

  mountMcp("/food", createFoodMcpServer);
  mountMcp("/dineout", createDineoutMcpServer);

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      mode: "LOCAL_STREAMABLE_HTTP_MCP",
      endpoints: { food: "/food", dineout: "/dineout" }
    });
  });

  return app;
}

const isMainModule =
  process.argv[1] &&
  import.meta.url.toLowerCase().endsWith(process.argv[1].replace(/\\/g, "/").toLowerCase());

if (isMainModule) {
  const port = Number(process.env.LOCAL_MCP_PORT ?? 3002);
  const app = createLocalMcpApp();
  app.listen(port, () => {
    console.log(`Local Streamable HTTP MCP Server listening on http://localhost:${port} (/food, /dineout)`);
  });
}
