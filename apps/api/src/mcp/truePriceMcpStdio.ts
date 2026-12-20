import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createTruePriceMcpServer } from "./truePriceMcpServer.js";

/**
 * Optional local stdio transport for desktop MCP hosts (Claude Desktop, Cursor, VS Code).
 * Zero login, zero network calls, zero Swiggy tokens.
 */
async function main() {
  const server = createTruePriceMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("TruePrice MCP stdio server failed:", err);
  process.exit(1);
});
