# SANDBOX_DATA_AND_TESTS.md — Demo Scenarios & Automated Test Plan

## 1. Six Built-In Campus Demo Scenarios (Backed by `packages/shared/data/sandbox_fixtures.json`)
All fixtures are stored canonically in `packages/shared/data/sandbox_fixtures.json` (shared by both `apps/api` and `apps/mcp-server`) using realistic Swiggy-compatible schemas anchored around a college campus (`lat: 30.5161, lng: 76.6598`, Chitkara University / Chandigarh-Punjab campus corridor).

| # | Prompt | Key Product Intelligence Demonstrated | Expected Outcome (Sandbox, Eco Saver ON, Swiggy One OFF) |
| :-: | :--- | :--- | :--- |
| **1** | `"veg pizza and fries under ₹200"` | Flagship multi-item pairing, Student coupon unlock, Quality-First vs Cheapest ranking, Swiggy One near-miss rescue, Dineout walk-in card | **#1 OvenStory Campus Express (₹194.87, 4.4★, Score 83.2)**, #2 La Pino'z Combo (₹197.37, 4.2★), #3 Budget Bite (₹148.81, 3.5★). Near-Miss: Domino's (₹214.82 → ₹192.40 w/ Swiggy One). Dineout: **The Crust Patio (₹179.55, 4.5★, 600m)**. |
| **2** | `"chicken biryani and coke under ₹220"` | Non-veg post-filtering WITHOUT dropping veg beverage (`Coke`), Combo SKU vs Main+Side comparison | **#1 Behrouz Student Bowls (₹213.xx, 4.4★)** via Combo/Main+Drink pairing + coupon, #2 Campus Zaika Biryani (4.1★). Dineout: **Nizam's Courtyard (₹199.xx, 4.3★, 900m)**. |
| **3** | `"paneer roll and cold coffee under ₹160"` | Tight hostel-budget unlock, 99 Store + Eco Saver synergy | **#1 Faasos Campus Wraps (≤₹160, 4.3★)** utilizing Eco Saver + `STUDENT35`, #2 Roll Express Hub. |
| **4** | `"2 veg burgers and fries under ₹250"` | Multi-quantity parsing (`quantity: 2` on burgers + `quantity: 1` on fries) | **#1 Burger Singh Campus (≤₹250, 4.3★)** with `quantity: 2` correctly multiplied into item subtotal before MOV coupon check! |
| **5** | `"sushi and matcha under ₹150"` | Graceful Zero-Result handling + honest explanation + Near-Miss / Budget-Bump CTA | Returns `results: []`, surfaces helpful empty state + nearby higher-budget options with 1-click `"Adjust budget"` helper (zero hallucinated ₹150 sushi!). |
| **6** | `"roll and pizza under ₹250"` | 2-Store Split Carts (`CartLeg[]`), independent per-leg billing & coupons, Cheap → Max ladder + `TruePrice Best Pick` | Returns mixed 1-store (`Budget Bite Cafe`, `Roll & Crust Bistro`) + 2-store splits (`Roll Express Hub + Budget Bite`, `Faasos + Budget Bite`, `Roll Express Hub + OvenStory` under ₹250) ordered Cheap → Max. |

---

## 2. Mandatory Automated Vitest Suite (`packages/shared/src/__tests__/`)

### A. `billCalculator.test.ts`
- `calculates OvenStory flagship cart exactly to ₹194.87` (assert `foodGst === 7.65`, `platformGst === 1.80`, `deliveryGst === 3.42`, `netPayable === 194.87`, `effectiveSavings === 85.30`).
- `waives delivery fee and delivery GST completely when Swiggy One applies` (Domino's drops from `₹214.82` to `₹192.40`).
- `never allows negative taxable food or negative delivery fee when coupon exceeds subtotal`.

### B. `compositeRanker.test.ts`
- `ranks OvenStory (83.2) > La Pino'z (73.4) > Budget Bite (52.8) on ₹200 cap` — proves high-quality, near-cap carts beat cheap low-rated fillers.
- `applies Bayesian damping so a 5.0★ store with 4 ratings does not beat a 4.4★ store with 1,420 ratings`.
- `strictly excludes any cart with netPayable > budgetCap from main results`.

### C. `couponOptimizer.test.ts`
- `filters out UPI_ONLY coupons when user paymentMode is COD`.
- `filters out STUDENT_REWARDS coupons when studentRewardsVerified is false`.
- `selects percentage coupon with maxCap vs flat coupon whichever yields higher rupee savings`.

### D. `cartPairer.test.ts`
- `matches both existing Combo SKUs and separate Main + Side pairs`.
- `preserves veg drinks/sides (Coke, Fries) when user asks for "chicken biryani and coke" (NON_VEG)`.
- `multiplies quantity correctly for "2 veg burgers and fries"`.
- `supports 2-store split carts sorted CHEAP_TO_MAX with independent per-leg billing and parallel ETA`.
- `enforces per-leg ₹1,000 safety cap (not combined sum) and sorts multiple options cheap-to-max`.

### E. `dineoutComparator.test.ts`
- `surfaces The Crust Patio (₹179.55, 4.5★, 0.6km) alongside OvenStory (₹194.87, 4.4★) with triggerReason === "BOTH"`.
- `suppresses Dineout card when weatherCondition is "RAINY" or "LATE_NIGHT"`.
- `suppresses Dineout card when venue distance exceeds max walkable threshold`.

### F. `cartSessionLock.test.ts` (`apps/api`)
- `serializes concurrent probeLiveCart calls for the same sessionId without interleaving update_food_cart and get_food_cart`.

### G. `addressLifecycle.test.ts` (`apps/api`)
- `GET /api/trueprice/addresses returns paginated saved addresses with defaultAddressId preselected`.
- `POST /api/trueprice/addresses creates a new address without requiring latitude/longitude and returns addressId directly`.
- `POST /api/trueprice/addresses surfaces HTTP 422 cleanly when provider returns ExpectedBusinessError (unresolved geocode)`.
- `DELETE /api/trueprice/addresses/:addressId rejects calls missing userConfirmed === true with HTTP 400`.

### H. Additional Tests (13 Test Files / 47 Tests Total)
- `cookieSession.test.ts` (`apps/api`): AES-256-GCM + `deflateRaw` round-trip, `>8 KB` chunk splitting strictly `<4,096 B`/cookie, stale-chunk cleanup, tamper rejection, stable HMAC user key across refreshes, per-cookie `/api/health` isolation, CSRF `403`, and multi-user MCP cache/logout isolation.
- `intentParser.test.ts` (`packages/shared`): compound keyword precision (no bare `roll`/`paneer`/`chole`/`coffee` leaks) and budget/dietary extraction.
- `customizationHelper.test.ts` (`packages/shared`): `variantsV2` + `dependsOn`, legacy `variations` (never mixed), `additive` vs `combination` `priceModel`, required `minAddons`.
- `dineoutComparator.test.ts` (`packages/shared`): `DISH_MATCH` + live `LIVE_OFFER_ESTIMATE` mode without fake 20% discount or invented dish totals.
- `liveSafetyRoutes.test.ts` (`apps/api`): HTTP `400 ADDRESS_REQUIRED` on `/cart/load`, `/cart/payment-options`, `/orders`, and sandbox `addressId` rejection on `/order/confirm` in `LIVE_MCP`; `SANDBOX` payment options and orders endpoints.
- `localMcpIntegration.test.ts` (`apps/api`): real Streamable HTTP MCP server (`:3002`) `/food`, `/dineout`, `get_payment_options`, `place_food_order` → `get_food_orders` persistence across stateless requests, and `searchMenuPaginated`.
- `orchestrator.test.ts` (`apps/api`): Scenarios 1–6 (incl. `1b`, `5b`), sequential multi-leg cart loading, order confirmation gate, and per-leg ₹1,000 safety cap.

> Canonical fixture file: `packages/shared/data/sandbox_fixtures.json` (shared by both `apps/api` and `apps/mcp-server`). Original frozen spec copy remains in `swiggy-trueprice-agent-specs-1/sandbox_fixtures.json`.
