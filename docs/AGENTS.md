# AGENTS.md — Swiggy TruePrice (Enhanced) AI Engineering Playbook

## 1. Mission & Product Identity
You are building **Swiggy TruePrice (Enhanced): Multi-Item AI Budget & Quality Finder**, a full-stack web application prototype for the **Swiggy Food for Thought 2.0** national campus innovation challenge.

**Core Value Proposition:**
A user enters a natural-language multi-item food request with a strict all-inclusive budget cap (e.g., `"veg pizza and fries under ₹200"`). TruePrice:
1. Parses multi-dish intent, dietary constraints, quantities, and exact payable ceiling.
2. Connects to **Swiggy Food MCP** (`https://mcp.swiggy.com/food`) and **Swiggy Dineout MCP** (`https://mcp.swiggy.com/dineout`) — with an instant toggle to a **Campus Sandbox Mode** using realistic Swiggy-schema fixtures for reliable offline/off-hours demos.
3. Assembles valid same-restaurant multi-item carts (existing combo SKUs OR `Main + Side` pairs) **AND** bounded **2–3 store split carts (`CartLeg[]`)** when combining dishes across distinct restaurants fits within budget.
4. Computes **checkout-inclusive final payable totals** upfront **strictly per `CartLeg`** (Base Items + Packaging + Eco Saver/Swiggy One Delivery + Platform Fee + GST - Best Auto-Applied Coupon/Student Offer), then aggregates split legs safely.
5. Surfaces **multiple varied options** (10–12 max, with diversity caps) ordered **Cheapest → Max (`CHEAP_TO_MAX`)** across `Lowest Cost`, `Mid-Range`, and `Near Budget Max` tiers, while pinning a **TruePrice Best Pick** callout (highest Bayesian Quality + Budget Utilization).
6. Surfaces a side-by-side **Swiggy Dineout Walk-In Card** when walking nearby beats delivery on price or quality within budget.
7. Supports **One-Tap Pre-Built Cart Loading** and **Resilient Sequential Multi-Leg Checkout** (tracking `remainingBudget`, surfacing live deltas, allowing `Skip Leg` if needed, with a 5-minute price-lock display and explicit human confirmation gate per leg before any destructive order/booking call).

---

## 2. Specification Map (Read Before Coding)
Read every specification document in this order before writing code:

| File | Purpose |
| :--- | :--- |
| `AGENTS.md` | Master rules, tech stack, build phases, and hard safety guardrails (this file). |
| `SYSTEM_ARCHITECTURE.md` | Full system topology, Two-Stage Pricing Pipeline, SSE streaming API, and TypeScript schemas. |
| `MCP_INTEGRATION.md` | Authoritative Swiggy Food & Dineout MCP endpoints, OAuth 2.1 + PKCE, exact 31-tool schemas, Cart Session Mutex, and Dual-Mode provider pattern. |
| `CALCULATION_ENGINE.md` | Indian food-delivery bill math (GST, fees, Eco Saver, Swiggy One), Auto-Coupon Optimizer, Bayesian Quality + Budget-Utilization Ranking, Dineout trigger rules, and verified numerical benchmarks. |
| `UI_UX_SPECIFICATION.md` | Clean Swiggy-native design tokens, component hierarchy, responsive layout, MCP Live Inspector drawer, and interaction flows. |
| `IMPLEMENTATION_GUIDE.md` | Monorepo folder tree, exact dependencies, `.env` setup, deterministic + LLM intent parser, and phase-by-phase acceptance checks. |
| `SANDBOX_DATA_AND_TESTS.md` | 6 campus demo scenarios, deterministic fixture contract (`packages/shared/data/sandbox_fixtures.json`), and Vitest unit/integration test cases (12 files / 42 tests). |
| `FFT2_DEMO_AND_RUBRIC_PLAYBOOK.md` | Alignment with Swiggy Food for Thought 2.0 judging rubric (70% Deck / 30% Prototype), 2.5-min video walkthrough script, and judge Q&A defense. |
| `packages/shared/data/sandbox_fixtures.json` | Canonical machine-readable, pre-verified campus restaurant, menu, coupon, and Dineout fixture dataset (shared by `apps/api` and `apps/mcp-server`). |

---

## 3. Target Tech Stack (Lightweight, Fast, Zero-Docker)
Optimized to run smoothly on an 8GB RAM Windows/macOS laptop with zero container overhead:
- **Monorepo:** npm workspaces (`apps/web`, `apps/api`, `apps/mcp-server`, `packages/shared`)
- **Local MCP Server (`apps/mcp-server`, port `3002`):** Stateless Streamable HTTP MCP server exposing `/food` and `/dineout` matching Swiggy's `structuredContent` schemas (backed by canonical `packages/shared/data/sandbox_fixtures.json`).
- **Frontend (`apps/web`, port `5173`):** React 18 + TypeScript + Vite + Tailwind CSS v3 + `lucide-react` + `framer-motion`
- **Backend (`apps/api`, port `3001`):** Node.js 20+ + TypeScript + Express + Zod + `@modelcontextprotocol/sdk` (Streamable HTTP client) + `@google/genai` (cached Gemini 2.5 Flash intent expansion with deterministic local fallback)
- **Shared Contracts (`packages/shared`):** Pure TypeScript interfaces, Zod schemas, calculation utilities, `customizationHelper`, and canonical `data/sandbox_fixtures.json`.
- **Testing:** Vitest (unit & integration tests across `packages/shared` and `apps/api`).

> **Docs Strategy:** `swiggy-trueprice-agent-specs-1/` is preserved as the frozen original challenge spec archive. All living engineering documentation lives in `docs/` and root `README.md`.

---

## 4. Non-Negotiable Engineering Guardrails
1. **Zero Fabricated Swiggy Identifiers:** Never invent or guess `restaurantId`, `menu_item_id`, `variation_id`, `groupId`, `couponCode`, `slotId`, or `addressId`. Never fall back to `"addr_campus_gate_1"` in `LIVE_MCP` mode (`400 ADDRESS_REQUIRED`).
2. **Single-Restaurant Cart Mutex:** Swiggy Food MCP ties the cart to ONE restaurant per authenticated user (`update_food_cart` flushes any prior restaurant). NEVER call `update_food_cart` concurrently across multiple restaurants. Never create two separate `CartLeg`s for the same `restaurantId` (merge items from the same store into one leg). Always execute Stage 2 Live Cart Verification and 2+ store sequential checkout through `CartSessionLock` one leg at a time.
3. **Hard Confirmation Gate & Check-Before-Retry:** NEVER automatically invoke `place_food_order`, `book_table`, `flush_food_cart`, or `delete_address` without an explicit user confirmation modal. Disable all automatic transport retries on `place_food_order` and `book_table`. On ambiguous failure/5xx in `LIVE_MCP`, surface **"Check Recent Orders"** (`get_food_orders`) instead of blind retry.
3b. **Address & Dineout Coordinate Lifecycle:** Always read `result.structuredContent`. Never ask users for `lat/lng` on `create_address`. In `LIVE_MCP`, auto-request browser GPS for Dineout and warn transparently if Dineout falls back to campus coordinates while Food uses a saved address.
3c. **Live Gateway Rate-Limit Protection:** Reuse persistent MCP clients sequentially (`180ms` gap on live OAuth), cache reads in RAM (`10m` addresses/menus, `3m` searches), default `autoVerifyTopN = 0`, surface HTTP `429` via `RateLimitError` + UI banner (never swallow into empty results).
3d. **Variant Format Integrity:** Use `resolveDefaultItemCustomization` to pick default in-stock options honoring `dependsOn` and `priceModel` (`additive` | `combination`). Send **either** `variants` **or** `variantsV2` per item — never both — and surface `modifier_issue` / `valid_addons` in Checkout.
4. **Builders Club ₹1,000 Safety Cap:** Enforce `leg.bill.netPayable <= 1000` **strictly per `CartLeg`** (per checkout order) on live Swiggy Food MCP checkout paths.
5. **Non-Veg Filter Workaround:** Swiggy Food MCP `search_menu` only accepts `vegFilter: 1` (veg-only) or `vegFilter: 0` (mixed). When the user requests non-veg (e.g., `"chicken biryani"`), pass `vegFilter: 0` and apply backend post-filtering (`item.isVeg === false`) while labeling results transparently.
6. **Honest Price Labels:** Visually distinguish between **Live Cart Verified** (returned directly by `get_food_cart`) and **TruePrice Estimated** (computed locally via `CALCULATION_ENGINE.md` before tapping "Load Cart").
7. **Human-Crafted Swiggy UI:** Strictly follow `UI_UX_SPECIFICATION.md`. Use Swiggy Warm Orange (`#FC8019`), Savings Green (`#1BA672`), Dineout Plum (`#5D1049`), crisp white cards on `#F8F9FA` canvas, tabular numerals, and generous whitespace. NO dark-mode neon AI slop, NO purple-blue gradients, NO cluttered glassmorphism.

---

## 5. Mandatory Build Sequence & Acceptance Gates
Execute strictly in phases. Run verification tests at the end of each phase before moving on:

- **Phase 1 — Shared Contracts & Math Core (`packages/shared`):**
  Implement Zod schemas, `BillCalculator`, `CouponOptimizer`, `CompositeRanker`, `CartPairer`, `DineoutComparator`, and deterministic `IntentParser`.
  *Gate:* All numerical benchmarks in `CALCULATION_ENGINE.md` pass via `npm test` to within `±₹0.01` and `±0.1` score points.
- **Phase 2 — Dual-Mode MCP Gateway (`apps/api/src/mcp` & `apps/mcp-server`):**
  Implement `ISwiggyMcpProvider`, `CampusSandboxMcpProvider` (backed by `packages/shared/data/sandbox_fixtures.json`), local stateless Streamable HTTP MCP Server (`apps/mcp-server` on `:3002`), `LiveSwiggyMcpProvider` (OAuth 2.1 + PKCE + persistent clients + RAM TTL caching + `RateLimitError`), `CartSessionLock`, and `McpTraceCollector`.
  *Gate:* Sandbox & Local MCP pass all 6 demo scenarios plus `getAddresses` / `createAddress` / `deleteAddress` / `getPaymentOptions` / `getFoodOrders`; Live provider passes OAuth 2.1 + PKCE + DCR (`POST /auth/register`) and read-only checks.
- **Phase 3 — TruePrice Orchestrator & SSE API (`apps/api/src/orchestrator`):**
  Build the Two-Stage Search Pipeline, `selectBalancedRestaurantIds`, SSE streaming progress endpoint (`POST /api/trueprice/search/stream`), synchronous fallback endpoint (`POST /api/trueprice/search`), On-Demand Live Cart Loader (`POST /api/trueprice/cart/load`), Payment Options (`GET /api/trueprice/cart/payment-options`), Recent Orders (`GET /api/trueprice/orders`), and Dineout Slot/Booking endpoints.
  *Gate:* `"veg pizza and fries under 200"` returns options ordered `CHEAP_TO_MAX` (Budget Bite `₹148.81` → OvenStory `₹194.87` [TruePrice Best Pick] → La Pino'z `₹197.37`), Domino's in `nearMisses`, and The Crust Patio in `dineoutComparison`; `"roll and pizza under 250"` returns 1-store + 2-store split options ordered `CHEAP_TO_MAX`.
- **Phase 4 — Swiggy-Native Frontend Core (`apps/web`):**
  Build Top Mode Bar (with live Swiggy Address Picker Dropdown, `+ Add New Swiggy Address` modal, Dineout GPS/Campus selector + mismatch banner, and mobile utility strip), Conversational Prompt Bar + 6 Quick Chips + Editable Intent Pills, SSE Thinking Stepper, Ranked TruePrice Cards with Expandable Bill Breakdown + honest live coupon labels, Dineout Side-by-Side Card (`DISH_MATCH` and `LIVE_OFFER_ESTIMATE`), and Near-Miss Rescue Drawer.
  *Gate:* Responsive mobile & desktop layout, zero build/TS errors, instant mode switching (`Eco Saver` / `Swiggy One` / `Local MCP` vs `Live Swiggy`).
- **Phase 5 — Pre-Built Cart Sheet, Dineout Booking Modal & Live MCP Inspector:**
  Implement One-Tap sequential multi-leg Cart Load flow (`remainingBudget`, `Skip Leg`, live `get_payment_options`, `modifier_issue` banner, `Check Recent Orders` recovery), 5-minute Price-Lock countdown timer, Confirmation Gate Modal, and collapsible Live MCP JSON-RPC & Math Score Inspector panel (with `Student Rewards` and `Auto-Verify Top N` toggles).
  *Gate:* End-to-end checks for all 6 demo scenarios pass smoothly with visible MCP trace logs.
- **Phase 6 — Polish, Error Boundaries & Demo Readiness:**
  Add graceful empty/error states (`RATE_LIMITED`, `AUTH_REQUIRED`, `ADDRESS_REQUIRED`, `unmatchedIntentLabels`), latency badges, keyboard shortcuts (`Enter` to search, `I` to toggle Inspector), and run full test suite (`npm test && npm run build`).
