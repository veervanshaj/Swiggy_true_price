# IMPLEMENTATION_GUIDE.md — Step-by-Step Engineering Blueprint

## 1. Repository Structure
```text
swiggy-trueprice/
├── package.json                      # npm workspaces root ("apps/*", "packages/*")
├── .env.example
├── docs/                             # Place all spec .md files here
├── packages/
│   └── shared/
│       ├── data/
│       │   └── sandbox_fixtures.json # Canonical single source for Sandbox & Local MCP
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── types.ts              # All TypeScript contracts (CartLeg[], variantsV2, orders, payments)
│           ├── schemas.ts            # Zod request/response validators
│           └── engine/
│               ├── billCalculator.ts
│               ├── couponOptimizer.ts
│               ├── compositeRanker.ts
│               ├── cartPairer.ts
│               ├── customizationHelper.ts
│               ├── dineoutComparator.ts
│               └── deterministicIntentParser.ts
├── apps/
│   ├── mcp-server/                   # Local stateless Streamable HTTP MCP server (:3002)
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.ts              # /food, /dineout, /health
│   │       └── servers.ts            # Swiggy-compatible tool schemas + pagination + orders + payments
│   ├── api/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts              # Express server entry (port 3001)
│   │       ├── config.ts             # Env validation
│   │       ├── llm/
│   │       │   └── intentService.ts  # Cached Gemini 2.5 Flash parser + deterministic fallback
│   │       ├── mcp/
│   │       │   ├── provider.interface.ts
│   │       │   ├── oauthManager.ts   # OAuth 2.1 + PKCE + token refresh
│   │       │   ├── cartSessionLock.ts# Per-session async FIFO mutex
│   │       │   ├── traceCollector.ts # Captures McpTraceEvent[]
│   │       │   ├── liveSwiggyMcpProvider.ts
│   │       │   └── sandboxMcpProvider.ts
│   │       ├── orchestrator/
│   │       │   └── truePriceOrchestrator.ts
│   │       └── routes/
│   │           ├── authRoutes.ts
│   │           └── truePriceRoutes.ts
│   └── web/
│       ├── package.json
│       ├── vite.config.ts            # Proxy /api -> http://localhost:3001
│       ├── tailwind.config.ts
│       ├── postcss.config.js
│       └── src/
│           ├── main.tsx
│           ├── App.tsx
│           ├── api/client.ts         # Fetch + SSE stream consumer + payment/orders clients
│           ├── store/useTruePriceStore.tsx
│           └── components/
│               ├── TopUtilityBar.tsx
│               ├── AddressPickerModal.tsx  # Live Swiggy get_addresses + create_address + delete_address guard
│               ├── OAuthConnectModal.tsx   # Swiggy OAuth 2.1 + PKCE login modal
│               ├── PromptSearchBox.tsx     # 6 quick-prompt chips incl. Roll & pizza ₹250
│               ├── IntentPillsBar.tsx
│               ├── ThinkingStepper.tsx
│               ├── RankedCartCard.tsx
│               ├── BillBreakdownAccordion.tsx
│               ├── DineoutAlternativeCard.tsx
│               ├── NearMissDrawer.tsx
│               ├── CartCheckoutSheet.tsx
│               ├── DineoutBookingModal.tsx
│               └── McpInspectorDrawer.tsx
```

*(API tests live in `apps/api/src/__tests__/`: `addressLifecycle.test.ts`, `cartSessionLock.test.ts`, `cookieSession.test.ts`, `liveSafetyRoutes.test.ts`, `localMcpIntegration.test.ts`, `orchestrator.test.ts`. Shared tests live in `packages/shared/src/__tests__/`: `billCalculator`, `cartPairer`, `compositeRanker`, `couponOptimizer`, `customizationHelper`, `dineoutComparator`, `intentParser`.)*

---

## 2. Exact Dependencies
- **Root (dev):** `concurrently`, `typescript`, `vitest`
- **`packages/shared`:** `zod`
- **`apps/mcp-server`:** `@modelcontextprotocol/sdk`, `@swiggy-trueprice/shared`, `cors`, `dotenv`, `express`, `zod`, `tsx` (dev), `@types/*` (dev)
- **`apps/api`:** `@google/genai`, `@modelcontextprotocol/sdk`, `@swiggy-trueprice/shared`, `cors`, `dotenv`, `express`, `zod`, `supertest` (dev), `tsx` (dev), `@types/*` (dev)
- **`apps/web`:** `react`, `react-dom`, `lucide-react`, `framer-motion`, `tailwindcss` (dev), `postcss` (dev), `autoprefixer` (dev), `vite` (dev), `@vitejs/plugin-react` (dev), `@types/react*` (dev)

See [`DOWNLOADED_DEPENDENCIES.md`](../DOWNLOADED_DEPENDENCIES.md) for exact installed versions, disk usage, and `npm audit` notes.

---

## 3. Environment Variables (`.env.example`)
```env
PORT=3001
FRONTEND_URL=http://localhost:5173
LOCAL_MCP_PORT=3002
LOCAL_FOOD_MCP_URL=http://localhost:3002/food
LOCAL_DINEOUT_MCP_URL=http://localhost:3002/dineout

# Optional: Gemini API for complex natural-language intent parsing.
# If omitted, DeterministicIntentParser handles standard prompts automatically at 0ms latency!
GEMINI_API_KEY=

# Swiggy MCP OAuth 2.1 + PKCE Configuration (for Live MCP Mode)
SWIGGY_FOOD_MCP_URL=https://mcp.swiggy.com/food
SWIGGY_DINEOUT_MCP_URL=https://mcp.swiggy.com/dineout
SWIGGY_AUTH_BASE_URL=https://mcp.swiggy.com
SWIGGY_REDIRECT_URI=http://localhost:3001/api/auth/swiggy/callback
# Optional: leave blank to use automatic OAuth 2.1 Dynamic Client Registration (POST /auth/register)
SWIGGY_CLIENT_ID=
SESSION_SECRET=change-this-to-32-byte-random-hex

# Default Billing Assumptions (Estimated Stage 1)
DEFAULT_PLATFORM_FEE=10
DEFAULT_ECO_SAVER_DISCOUNT=10
```

---

## 4. Hybrid Intent Parser (`intentService.ts` + `deterministicIntentParser.ts`)
Never let LLM latency or missing API keys break the prototype!
1. **Deterministic Fast-Path (`deterministicIntentParser.ts`):**
   - Extracts budget ceiling via regex: `/(?:under|below|within|max|budget|<=|less than|upto|up to)?\s*(?:₹|rs\.?|inr)?\s*(\d{2,4})/i` (prefers numbers preceded by `under/below/₹/rs`). Default cap `200` if omitted (flag `confidence: 0.7`).
   - Extracts dietary intent:
     - `VEG` if `(veg|vegetarian|paneer|pure veg)` and NOT `non-veg`/`chicken`/`egg`/`mutton`.
     - `NON_VEG` if `(non[- ]?veg|chicken|egg|mutton|fish|prawn)`.
     - `ANY` otherwise.
   - Splits dish phrases on `(and|with|\+|plus|&|,)`, extracts leading quantity (`"2 veg burgers"` → `quantity: 2, label: "burger"`), strips filler words (`find me`, `get me`, `i want`, `order`, `under 200`, `for`, `rs`).
   - Maps common aliases to keyword arrays (e.g., `fries` → `["fries", "french fries", "peri peri fries", "peri-peri fries"]`, `coke` → `["coke", "coca cola", "cola", "pepsi", "thums up"]`, `pizza` → `["pizza", "margherita", "farmhouse", "cheese pizza"]`).
2. **Gemini Structured Upgrade (`gemini-2.5-flash`):**
   - Triggers when `GEMINI_API_KEY` is configured AND any of: fuzzy adjectives (`high protein`, `spicy`, `comfort`, `healthy`, `crispy`, `filling`, `light`, `midnight`, `cheat`, `guilt free`, `something`), `confidence < 0.85`, `wordCount > 9`, or `!isKnownDishAlias(item.label)`.
   - Calls Gemini with `responseMimeType: "application/json"`, `temperature: 0.1`, strict Zod validation, `2500ms` timeout (silent fallback to `deterministicIntentParser`), 30-minute in-memory cache, and merges Gemini synonyms with deterministic keywords.

---

## 5. Multi-Item Cart Pairer Algorithm (`cartPairer.ts`)
Given `intents: DishIntent[]` (1 to 6 intents per schema) and a restaurant's available `inStock` menu items:

1. **Dietary Enforcement:**
   - If `dietary === "VEG"`, drop all items where `item.isVeg === false`.
   - If `dietary === "NON_VEG"`, for any intent explicitly tagged non-veg (e.g., `"chicken biryani"`), require `item.isVeg === false`; allow veg sides/drinks (`coke`, `fries`, `raita`)! *(Critical edge case: `"chicken biryani and coke"` MUST NOT reject veg Coke!)*
2. **Combo SKU Fast-Match:**
   - Check if any single menu item (`isComboSku === true` or name matches ALL `intents` keywords) satisfies every requested intent in one SKU.
   - Wrap it as a valid candidate cart with `matchedIntentIds = intents.map(i => i.id)`.
3. **Multi-Item Combinatorial Pairing:**
   - For each intent $k$, select top 3 matching menu items from that restaurant (scored by keyword match precision + item rating + price reasonableness `<= budgetCap * 1.45`).
   - Resolve default item customizations (`resolveDefaultItemCustomization`) honoring `variations` vs `variantsV2` (`dependsOn`, `priceModel`).
   - Compute Cartesian product across intents (at most $3^2 = 9$ or $3^3 = 27$ combinations per restaurant — sub-millisecond!).
   - Filter out pairs where `rawSubtotal > budgetCap * 1.55` (cannot plausibly clear cap even with aggressive coupons).
4. **Per-Restaurant & Cross-Store Split Pruning (`generateMultiCartOptions`):**
   - Run `BillCalculator` + `CouponOptimizer` strictly **per `CartLeg`** (never across combined stores; same-store items always merge into 1 leg).
   - Retain up to **2 distinct options** per single store, plus bounded **2–3 store split carts** (pruned to top 5 stores per intent via standalone all-in lower bounds before cross-joining, capped at max 2 splits sharing the same primary store).
   - Return 10–12 varied valid options sorted **`CHEAP_TO_MAX`** (`Lowest Cost` → `Mid-Range` → `Near Budget Max`) alongside `bestSmartPickCartId`.
   - Retain closest `nearMisses` (`netPayable <= budgetCap + 35`) for the Near-Miss Rescue drawer.

---

## 6. Verification Checklist
Run these exact checks before declaring build complete:
1. `npm test` → builds `packages/shared` and passes all **13 test files / 47 tests**.
2. `npm run build` → compiles `packages/shared`, `apps/mcp-server`, `apps/api`, and `apps/web` with zero errors.
3. `npm run dev` → MCP (`:3002`), API (`:3001`), and Web (`:5173`) start cleanly (`/health` and `/api/health` return `ok: true`).
4. Verify SSE stream on `"veg pizza and fries under ₹200"` (`CHEAP_TO_MAX`: Budget Bite `₹148.81` → OvenStory `₹194.87` [Best Smart Pick, Score `83.2`] → La Pino'z `₹197.37` [Score `73.4`], Near-Miss Domino's `₹214.82` → `₹192.40` with Swiggy One ON, Dineout Crust Patio `₹179.55`), and `"roll and pizza under ₹250"` returns 1-store + 2-store split carts ordered `CHEAP_TO_MAX`.
5. Verify `LIVE_MCP` guards: `/cart/load`, `/cart/payment-options`, `/orders` return `400 ADDRESS_REQUIRED` when `addressId` is missing; `/order/confirm` rejects `addr_campus_gate_1` in `LIVE_MCP`.
6. Open `CartCheckoutSheet` → verify `update_food_cart → fetch_food_coupons → apply_food_coupon → get_food_cart` + `get_payment_options` trace events, Price-Lock timer, sequential leg checkout (`Skip Leg` + per-leg confirmation + `Check Recent Orders`).
7. Keep live Swiggy MCP testing minimal & spaced (never burst; default `autoVerifyTopN = 0`).
