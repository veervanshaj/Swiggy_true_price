# IMPLEMENTATION_GUIDE.md — Step-by-Step Engineering Blueprint

## 1. Repository Structure
```text
swiggy-trueprice/
├── package.json                      # npm workspaces root ("apps/*", "packages/*")
├── .env.example
├── docs/                             # Place all spec .md files here
├── packages/
│   └── shared/
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── types.ts              # All TypeScript contracts
│           ├── schemas.ts            # Zod request/response validators
│           ├── engine/
│           │   ├── billCalculator.ts
│           │   ├── couponOptimizer.ts
│           │   ├── compositeRanker.ts
│           │   ├── cartPairer.ts
│           │   ├── dineoutComparator.ts
│           │   └── deterministicIntentParser.ts
│           └── __tests__/
│               ├── billCalculator.test.ts
│               ├── compositeRanker.test.ts
│               ├── cartPairer.test.ts
│               └── intentParser.test.ts
├── apps/
│   ├── api/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts              # Express server entry (port 3001)
│   │       ├── config.ts             # Env validation
│   │       ├── data/
│   │       │   └── sandbox_fixtures.json
│   │       ├── llm/
│   │       │   └── intentService.ts  # Gemini structured parser + deterministic fallback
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
│       └── src/
│           ├── main.tsx
│           ├── App.tsx
│           ├── api/client.ts         # Fetch + SSE stream consumer
│           ├── store/useTruePriceStore.ts
│           └── components/
│               ├── TopUtilityBar.tsx
│               ├── AddressPickerModal.tsx  # Live Swiggy get_addresses + create_address + delete_address guard
│               ├── PromptSearchBox.tsx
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

---

## 2. Exact Dependencies
- **Root:** `concurrently`, `typescript`, `vitest`
- **`packages/shared`:** `zod`
- **`apps/api`:** `express`, `cors`, `dotenv`, `zod`, `@modelcontextprotocol/sdk`, `@google/genai`, `tsx` (dev)
- **`apps/web`:** `react`, `react-dom`, `lucide-react`, `framer-motion`, `tailwindcss`, `vite`, `@vitejs/plugin-react`

---

## 3. Environment Variables (`.env.example`)
```env
PORT=3001
FRONTEND_URL=http://localhost:5173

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
2. **Gemini Structured Upgrade (when `GEMINI_API_KEY` is configured and query has >6 words or fuzzy adjectives like `"high protein"`, `"spicy"`, `"comfort food"`):**
   - Calls Gemini with `responseMimeType: "application/json"` and strict Zod validation.
   - Timeout after `2500ms` → silently fall back to `deterministicIntentParser`.

---

## 5. Multi-Item Cart Pairer Algorithm (`cartPairer.ts`)
Given `intents: DishIntent[]` (1 to 4 intents) and a restaurant's available `inStock` menu items:

1. **Dietary Enforcement:**
   - If `dietary === "VEG"`, drop all items where `item.isVeg === false`.
   - If `dietary === "NON_VEG"`, for any intent explicitly tagged non-veg (e.g., `"chicken biryani"`), require `item.isVeg === false`; allow veg sides/drinks (`coke`, `fries`, `raita`)! *(Critical edge case: `"chicken biryani and coke"` MUST NOT reject veg Coke!)*
2. **Combo SKU Fast-Match:**
   - Check if any single menu item (`isComboSku === true` or name matches ALL `intents` keywords) satisfies every requested intent in one SKU.
   - Wrap it as a valid candidate cart with `matchedIntentIds = intents.map(i => i.id)`.
3. **Multi-Item Combinatorial Pairing:**
   - For each intent $k$, select top 3 matching menu items from that restaurant (scored by keyword match precision + item rating + price reasonableness `<= budgetCap * 1.35`).
   - Compute Cartesian product across intents (at most $3^2 = 9$ or $3^3 = 27$ combinations per restaurant — sub-millisecond!).
   - Filter out pairs where `rawSubtotal > budgetCap * 1.55` (cannot plausibly clear cap even with aggressive coupons).
4. **Per-Restaurant & Cross-Store Split Pruning (`generateMultiCartOptions`):**
   - Run `BillCalculator` + `CouponOptimizer` strictly **per `CartLeg`** (never across combined stores; same-store items always merge into 1 leg).
   - Retain up to **2 distinct options** per single store, plus bounded **2–3 store split carts** (pruned to top 5 stores per intent via standalone all-in lower bounds before cross-joining, capped at max 2 splits sharing the same primary store).
   - Return 10–12 varied valid options sorted **`CHEAP_TO_MAX`** (`Lowest Cost` → `Mid-Range` → `Near Budget Max`) alongside `bestSmartPickCartId`.
   - Retain closest `nearMisses` (`netPayable <= budgetCap + 35`) for the Near-Miss Rescue drawer.

---

## 6. Verification Checklist Per Phase
Run these exact checks before declaring build complete:
1. `npm run test --workspace=packages/shared` → 100% pass on bill math, coupon optimizer, composite ranker, non-veg + veg-side pairing (`"chicken biryani and coke"`), and intent parser.
2. `npm run dev` → Both API (`:3001`) and Web (`:5173`) start cleanly with zero TypeScript errors.
3. Verify SSE stream on `"veg pizza and fries under ₹200"` returns options ordered `CHEAP_TO_MAX` (Budget Bite `₹148.81` → OvenStory `₹194.87` [Best Smart Pick, Score `83.2`] → La Pino'z `₹197.37` [Score `73.4`]), Near-Miss Domino's (`₹214.82` → `₹192.40` with Swiggy One ON), Dineout Crust Patio (`₹179.55`), and `"roll and pizza under ₹250"` returns a Cheap → Max mix of 1-store + 2-store split carts.
4. Toggle Weather to `RAINY` → verify Dineout card hides cleanly with weather explanation.
5. Click `Load Pre-Built Cart` on Rank #1 → verify Checkout Sheet opens, `McpTraceEvent` logs `update_food_cart → fetch_food_coupons → apply_food_coupon → get_food_cart`, and Price-Lock timer ticks down smoothly.
6. Open the Address Picker in `TopUtilityBar` → verify `GET /api/trueprice/addresses` populates saved addresses (preselecting `defaultAddressId`), creating a new address via `POST /api/trueprice/addresses` immediately selects the returned `addressId` without asking for coordinates, and deleting an address triggers the mandatory confirmation modal.
