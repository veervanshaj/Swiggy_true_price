import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env when running from workspace or root
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

export const config = {
  port: Number(process.env.PORT ?? 3001),
  frontendUrl: process.env.FRONTEND_URL ?? "http://localhost:5173",
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
  localMcpPort: Number(process.env.LOCAL_MCP_PORT ?? 3002),
  localFoodMcpUrl: process.env.LOCAL_FOOD_MCP_URL ?? "http://localhost:3002/food",
  localDineoutMcpUrl: process.env.LOCAL_DINEOUT_MCP_URL ?? "http://localhost:3002/dineout",
  swiggyFoodMcpUrl: process.env.SWIGGY_FOOD_MCP_URL ?? "https://mcp.swiggy.com/food",
  swiggyDineoutMcpUrl: process.env.SWIGGY_DINEOUT_MCP_URL ?? "https://mcp.swiggy.com/dineout",
  swiggyAuthBaseUrl: process.env.SWIGGY_AUTH_BASE_URL ?? "https://mcp.swiggy.com",
  swiggyRedirectUri: process.env.SWIGGY_REDIRECT_URI ?? "http://localhost:3001/api/auth/swiggy/callback",
  swiggyClientId: process.env.SWIGGY_CLIENT_ID?.trim() || "",
  sessionSecret: process.env.SESSION_SECRET ?? "dev-fallback-secret-32-bytes-minimum!!",
  defaultPlatformFee: Number(process.env.DEFAULT_PLATFORM_FEE ?? 10),
  defaultEcoSaverDiscount: Number(process.env.DEFAULT_ECO_SAVER_DISCOUNT ?? 10),
  enableTruePriceMcp: (process.env.ENABLE_TRUEPRICE_MCP ?? "true").toLowerCase() !== "false"
};
