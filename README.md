# Swiggy TruePrice (Enhanced)

Multi-item AI budget & quality finder built on top of **Swiggy Food MCP** and **Swiggy Dineout MCP**. Enter a natural-language request like `"roll and pizza under ₹250"` and TruePrice evaluates **1-store combos** and **bounded 2–3 store split carts (`CartLeg[]`)** with checkout-inclusive math (items + packaging + delivery + platform fee + GST − coupons), ordered **Cheap → Max** alongside a pinned **TruePrice Best Pick**.

---

## Architecture & Workspace Ports

| Workspace | Port | Role |
| :--- | :---: | :--- |
| `packages/shared` | — | Shared TypeScript types, Zod schemas, Bill/Coupon/Ranker/Pairer/Dineout math engines, `customizationHelper`, compound-safe `deterministicIntentParser`, and canonical `data/sandbox_fixtures.json`. |
| `apps/mcp-server` | `3002` | Real local stateless Streamable HTTP MCP server (`/food`, `/dineout`, `/health`) matching Swiggy's `structuredContent` schemas. |
| `apps/api` | `3001` | Express orchestrator, SSE stream API (`/api/trueprice/search/stream`), OAuth 2.1 + PKCE manager, persistent MCP client pool with RAM TTL caching, `CartSessionLock`, and cached Gemini 2.5 Flash intent expansion. |
| `apps/web` | `5173` | React 18 + Vite + Tailwind CSS v3 Swiggy-native UI with Cheap → Max ladder, `CartCheckoutSheet` sequential checkout, honest live Dineout cards, responsive mobile controls, and Live MCP Inspector (`I` shortcut). |

> **Docs Strategy:** Living engineering documentation lives in [`docs/`](docs/). The original frozen challenge spec archive remains untouched in `swiggy-trueprice-agent-specs-1/`. Installed package sizes and versions are tracked in [`DOWNLOADED_DEPENDENCIES.md`](DOWNLOADED_DEPENDENCIES.md).

---

## Quick Start

1. **Install dependencies** (already installed if cloned from workspace):
   ```powershell
   npm install
   ```

2. **Configure `.env`** (copy from `.env.example` if needed):
   ```env
   PORT=3001
   LOCAL_MCP_PORT=3002
   LOCAL_FOOD_MCP_URL=http://localhost:3002/food
   LOCAL_DINEOUT_MCP_URL=http://localhost:3002/dineout
   FRONTEND_URL=http://localhost:5173
   SESSION_SECRET=<32-byte hex secret>
   DEFAULT_PLATFORM_FEE=10
   DEFAULT_ECO_SAVER_DISCOUNT=10
   GEMINI_API_KEY=<optional Gemini API key for fuzzy intent expansion>
   ```

3. **Run all 3 servers:**
   ```powershell
   npm run dev
   ```
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:3001/api/health`
   - Local MCP Server: `http://localhost:3002/health`

4. **Test & Build:**
   ```powershell
   npm test
   npm run build
   ```

---

## Local MCP vs Live Swiggy Mode

- **Local MCP (`:3002`, default):** Safe, instant, zero rate-limit demo mode speaking real Streamable HTTP JSON-RPC over `packages/shared/data/sandbox_fixtures.json` (includes Scenarios 1–6 including `"roll and pizza under ₹250"`).
- **Live Swiggy MCP (`https://mcp.swiggy.com/food` & `/dineout`):** Connects via OAuth 2.1 + PKCE + Dynamic Client Registration. User tokens are **never** saved on the backend disk or global singleton RAM — they are `deflateRaw`-compressed, **AES-256-GCM encrypted**, and split across chunked `HttpOnly; SameSite=Lax` browser cookies (`tp_swg.n` + `tp_swg.0..7`, `≤ 3,600 B`/chunk, `Secure` on HTTPS/production), safely avoiding the 4 KB per-cookie browser limit.
- **Multi-user isolation & CSRF:** Backend MCP client pools, TTL caches (`max 1,000` LRU entries), polite request spacing, refresh deduplication, and `CartSessionLock` keys are all scoped per HMAC-derived user key; state-changing routes enforce Origin CSRF validation.

### Live Rate-Limit & Safety Guardrails
- **Persistent sequential clients:** Reuses one MCP client per endpoint with a `180ms` gap on live OAuth calls (no burst connections).
- **RAM TTL caches:** `get_addresses` and `get_restaurant_menu` cached for 10 min; searches cached for 3 min.
- **`autoVerifyTopN` defaults to `0`:** Avoids mutating your real Swiggy cart or spending extra gateway quota during search. Raise to `1` or `2` inside the MCP Inspector (`I`) only when desired.
- **HTTP `429` handling:** Surfaces Swiggy `agentgateway` throttling clearly with a retry / Local MCP switch banner instead of returning empty results.
- **No silent sandbox fallbacks in Live mode:** Missing `addressId` returns `400 ADDRESS_REQUIRED`; `studentRewardsVerified` defaults to `false` in Live mode; Dineout warns when browser GPS is unavailable.
- **Order safety:** ₹1,000 Builders Club cap enforced strictly per `CartLeg`, explicit confirmation checkbox required per leg, zero auto-retries on `place_food_order` / `book_table`, and **Check Recent Orders** (`get_food_orders`) recovery on ambiguous order errors.
- **Live customizations:** Honors either `variations` or `variantsV2` (never both), `dependsOn`, `priceModel` (`additive` | `combination`), and surfaces `modifier_issue` / `valid_addons`.

---

## Live Deployment (Google Cloud Run)

- **URL:** `https://swiggy-trueprice-373849876251.us-central1.run.app`
- **GCP Project / Region:** `project-eb5d7733-4270-4d0d-8e9` / `us-central1` *(note: `asia-south1` Mumbai hit a project region-initialization quota error during deploy; `us-central1` was already initialized and serves the same built container)*
- **Architecture:** Single container (`Dockerfile`, `node:22-alpine`) serving `apps/web/dist` + `/api/*` (`CampusSandboxMcpProvider` for Sandbox mode, direct `https://mcp.swiggy.com` for Live mode with encrypted chunked `HttpOnly; Secure; SameSite=Lax` cookies).
- **Secrets (Secret Manager):** `gemini-api-key` → `GEMINI_API_KEY`, `trueprice-session-secret` → `SESSION_SECRET`.
- **Scaling:** `min-instances=0`, `max-instances=2`, `512Mi` RAM, `1` CPU, `120s` timeout.

## Key API Endpoints

- `POST /mcp` — Stateless zero-login **TruePrice Math Engine MCP Server** (Option 2; toggle via `ENABLE_TRUEPRICE_MCP=false`). See [`docs/TRUEPRICE_MCP_CONNECT.md`](docs/TRUEPRICE_MCP_CONNECT.md) for Claude/ChatGPT/VS Code setup and instant rollback steps.
- `GET /api/health`
- `GET /api/trueprice/addresses?mode=SANDBOX|LIVE_MCP&page=1`
- `POST /api/trueprice/addresses` | `DELETE /api/trueprice/addresses/:addressId`
- `POST /api/trueprice/search` | `POST /api/trueprice/search/stream` (SSE)
- `POST /api/trueprice/cart/load`
- `GET /api/trueprice/cart/payment-options?mode=...&addressId=...`
- `POST /api/trueprice/order/confirm`
- `GET /api/trueprice/orders?mode=...&addressId=...`
- `GET /api/trueprice/dineout/slots?restaurantId=...&lat=...&lng=...&mode=...`
- `POST /api/trueprice/dineout/book`
