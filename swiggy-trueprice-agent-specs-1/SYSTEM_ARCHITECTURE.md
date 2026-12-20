# SYSTEM_ARCHITECTURE.md — Swiggy TruePrice (Enhanced)

## 1. Architectural Overview
Swiggy TruePrice solves a real distributed-systems constraint inside Swiggy's live MCP infrastructure: **Swiggy Food MCP maintains a single mutable server-side cart per authenticated user.** Calling `update_food_cart` for Restaurant B immediately flushes Restaurant A's cart.

To deliver fast, accurate, all-inclusive multi-item pricing without corrupting user cart state or causing 15-second latency, TruePrice implements a **Two-Stage Hybrid Pricing Architecture**:

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        FRONTEND (React + Vite + Tailwind)                  │
│  Prompt Bar │ Intent Pills │ Ranked Cards │ Dineout Card │ Cart Sheet      │
│  Live MCP & Score Inspector Drawer (Collapsible for Demo/Judges)           │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ REST + Server-Sent Events (SSE)
┌───────────────────────────────▼────────────────────────────────────────────┐
│                   TRUEPRICE ORCHESTRATOR API (Express + TS)                │
│                                                                            │
│  1. IntentParser (Gemini Structured JSON + Deterministic Local Fallback)   │
│  2. Parallel Discovery Coordinator (Food Menus + Dineout Nearby Venues)    │
│  3. Multi-Item Cart Pairer (Combo SKU Matcher + Main/Side Combinator)      │
│  4. Stage 1: Local TruePrice Estimator + Auto-Coupon Optimizer (Fast)      │
│  5. Stage 2: Mutex-Serialized Live Cart Verifier (Top-K Authoritative)     │
│  6. Composite Quality + Budget-Utilization Ranker & Dineout Comparator     │
│  7. Price-Lock Manager (5-Min Quote Cache + Timestamp Metadata)            │
└───────────────┬────────────────────────────────────────┬───────────────────┘
                │ ISwiggyMcpProvider Interface           │
    ┌───────────▼──────────────────┐        ┌────────────▼───────────────────┐
    │   LIVE SWIGGY MCP PROVIDER   │        │  CAMPUS SANDBOX MCP PROVIDER   │
    │ • OAuth 2.1 + PKCE Manager   │        │ • Deterministic Campus Dataset │
    │ • Streamable HTTP JSON-RPC   │        │ • Exact Swiggy MCP Envelopes   │
    │ • POST mcp.swiggy.com/food   │        │ • Realistic Latency Simulation │
    │ • POST mcp.swiggy.com/dineout│        │ • Zero-Failure Demo Guarantee  │
    │ • CartSessionLock (Mutex)    │        │ • Full MCP Trace Emission      │
    └──────────────────────────────┘        └────────────────────────────────┘
```

---

## 2. Two-Stage Pricing & Verification Pipeline

### Stage 0 — Natural-Language Intent Extraction (< 400ms)
Input: `"veg pizza and fries under ₹200"` + User Context (`location`, `studentRewardsVerified`, `swiggyOneActive`, `ecoSaverEnabled`, `paymentPreference`).
Output: Structured `ParsedBudgetIntent`:
- `items`: `[{ label: "pizza", keywords: ["pizza", "margherita", "cheese pizza"], quantity: 1, role: "main" }, { label: "fries", keywords: ["fries", "french fries", "peri peri fries"], quantity: 1, role: "side" }]`
- `budgetCapInr`: `200`
- `dietary`: `"VEG"` (`"VEG" | "NON_VEG" | "ANY"`)
- `fulfillmentPreference`: `"BOTH"` (`"DELIVERY" | "DINEOUT" | "BOTH"`)
- `rawQuery`: original text

### Stage 1 — Parallel Read-Only Discovery & Local Cart Assembly (800ms–1,800ms)
All Stage 1 calls are **strictly read-only** and executed via `Promise.allSettled`:
1. **Food Dish Search:** For each requested item intent (e.g., `pizza` and `fries`), invoke `search_menu(query, location, veg)` in parallel. Also invoke a combined search (`search_menu("pizza fries combo")`) to catch pre-bundled Combo SKUs.
2. **Restaurant Intersection:** Group returned items by `restaurant_id`.
   - **Priority Set A (Direct Intersection):** Open restaurants (`availabilityStatus === "OPEN"`) appearing in EVERY dish intent bucket OR having a single Combo SKU matching all dish intents.
   - **Priority Set B (Menu Enrichment):** For top-rated restaurants matching only the primary dish (e.g., high-rated pizza spots where `fries` didn't appear on page 1 of `search_menu`), fetch `get_restaurant_menu(restaurantId)` in parallel (capped at top 4 restaurants) to find matching side dishes (`inStock === 1`).
3. **Multi-Item & Multi-Store Cart Combinator (`CartPairer` / `generateMultiCartOptions`):**
   - **Single-Store Options:** For each qualifying restaurant, generate multiple valid pairings (Combo SKU + `Main + Side` tiers) and retain up to **2 distinct options** per single store.
   - **Bounded Cross-Store Split Options (`CartLeg[]`, 2–3 stores):** For 2+ dish intents, prune to the top 4–5 stores per intent using standalone all-in cost lower bounds, then cross-join into 2–3 distinct restaurant splits (always merging repeated `restaurantId`s into one leg).
   - **Per-Leg Billing & Diversity:** Run `CouponOptimizer` + `BillCalculator` + `₹1,000` safety check strictly **per `CartLeg`**. Return up to 10–12 varied options sorted **`CHEAP_TO_MAX`** (`Lowest Cost`, `Mid-Range`, `Near Budget Max`) with max 2 splits sharing the same primary store, while flagging `bestSmartPickCartId`.
4. **Dineout Parallel Discovery:** Concurrently call `search_restaurants_dineout(query, lat, lng)` (using the primary cuisine/dish keyword) to locate nearby Dineout partner venues within 3.0 km.
5. **Local TruePrice Estimation & Coupon Optimization:**
   - Run `BillCalculator` + `CouponOptimizer` on every candidate cart.
   - Partition into:
     - `validCandidates`: `netPayable <= budgetCap`
     - `nearMissCandidates`: `budgetCap < netPayable <= budgetCap + 25` (also simulate whether toggling Eco Saver or Swiggy One rescues the cart under budget!).
   - Rank `validCandidates` using `CompositeRanker` and shortlist **Top 5**.

### Stage 2 — Authoritative Live Cart Verification (Live MCP Mode Only)
Because Swiggy Food MCP has **one cart per user**:
- **Option A (Fast Quote + On-Demand Live Verify — Default for low latency):**
  Immediately return Stage 1 ranked cards marked `pricingSource: "ESTIMATED"` (or `"VERIFIED"` for Top 1–2 if `verifyTopN = 2` is enabled). When the user taps **"Load Pre-Built Cart"** on any card, run the authoritative MCP sequence inside `CartSessionLock`:
  1. `update_food_cart(addressId, restaurantId, restaurantName, cartItems)`
  2. `fetch_food_coupons(addressId)` → pick maximum applicable discount coupon matching `paymentPreference`
  3. `apply_food_coupon(couponCode, addressId)`
  4. `get_food_cart(addressId, restaurantName)` → extract exact authoritative `pricing.to_pay`, taxes, fees, and applied coupon.
- **Option B (Auto-Verify Top 2 — Toggleable in Demo Mode):**
  Sequentially probe Top 2 finalists through `CartSessionLock`, capture authoritative `to_pay` + live coupons, and leave Rank #1 pre-loaded in the cart (or flush cleanly if user exits). Re-run `CompositeRanker` if live `to_pay` shifts rankings or pushes a candidate over `budgetCap`.

### Stage 3 — Multi-Channel Dineout Comparison & Response Assembly
Evaluate nearby Dineout candidates via `DineoutComparator`:
- Check practical walk-in conditions (open now / slot available within 45 min, walking distance `<= 1.5 km` or campus shuttle `<= 3.0 km`, weather/time suitability toggle).
- Compute Dineout estimated all-inclusive bill (menu items + 5% GST - Dineout instant bill discount - Student Rewards perk; ₹0 delivery, ₹0 packaging, ₹0 platform fee).
- Surface the top Dineout card side-by-side if it satisfies the trigger condition in `CALCULATION_ENGINE.md`.

---

## 3. Core Shared TypeScript Contracts (`packages/shared/src/types.ts`)

```typescript
export type DietaryFilter = "VEG" | "NON_VEG" | "ANY";
export type PaymentMode = "UPI" | "COD";
export type DataSourceMode = "SANDBOX" | "LIVE_MCP";
export type PricingVerificationStatus = "LIVE_CART_VERIFIED" | "TRUEPRICE_ESTIMATED";

export interface DishIntent {
  id: string;
  label: string;           // e.g. "pizza"
  keywords: string[];      // e.g. ["pizza", "margherita", "farmhouse"]
  quantity: number;        // default 1
  role: "main" | "side" | "beverage" | "dessert" | "any";
}

export interface ParsedBudgetIntent {
  rawQuery: string;
  items: DishIntent[];
  budgetCapInr: number;
  dietary: DietaryFilter;
  fulfillmentPreference: "BOTH" | "DELIVERY" | "DINEOUT";
  parserUsed: "GEMINI_LLM" | "DETERMINISTIC_RULES";
  confidence: number;      // 0..1
}

export type SwiggyAddressCategory =
  | "HOME"
  | "WORK"
  | "OFFICE"
  | "FRIENDS_AND_FAMILY"
  | "OTHER";

export interface AddressSummary {
  id: string;                  // Exact Swiggy addressId (pass to Food MCP tools)
  addressLine: string;
  phoneNumber?: string;
  addressCategory?: SwiggyAddressCategory;
  addressTag?: string;
}

export interface AddressListResponse {
  addresses: AddressSummary[];
  defaultAddressId: string | null; // From Swiggy resolution.defaultAddressId
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  source: DataSourceMode;
}

export interface CreateAddressInput {
  fullAddress: string;
  addressLine: string;
  addressLine2?: string;
  locality: string;
  city: string;
  postalCode: string;
  addressCategory: SwiggyAddressCategory;
  addressTag?: string;
  userName: string;
  userPhone: string;
  receiverName?: string;       // Only when delivering to someone else
  receiverPhone?: string;
  // Omit latitude/longitude unless explicitly volunteered; Swiggy geocodes server-side
  latitude?: number;
  longitude?: number;
}

export interface CreateAddressResponse {
  addressId: string;           // Hand directly to Food search/cart tools without re-calling get_addresses
  address: AddressSummary;
  source: DataSourceMode;
}

export interface UserContext {
  campusId: string;
  label: string;           // e.g. "Chitkara University Gate 1"
  addressId?: string;      // Live Swiggy MCP addressId
  latitude: number;
  longitude: number;
  studentRewardsVerified: boolean;
  swiggyOneActive: boolean;
  ecoSaverEnabled: boolean;
  paymentMode: PaymentMode;
  weatherCondition: "CLEAR" | "RAINY" | "LATE_NIGHT";
  mode: DataSourceMode;
  autoVerifyTopN: number;  // 0, 1, or 2 in LIVE_MCP mode
}

export interface CartLineItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  isVeg: boolean;
  itemRating?: number;
  variationId?: string;
  variationLabel?: string;
  addonIds?: Array<{ groupId: string; choiceId: string; name: string; price: number }>;
  matchedIntentIds: string[]; // supports single combo matching ["intent_1", "intent_2"]
  isComboSku: boolean;
}

export interface AppliedCouponInfo {
  code: string;
  title: string;
  discountAmount: number;
  minOrderValue: number;
  source: "RESTAURANT" | "STUDENT_REWARDS" | "PAYMENT_PROMO";
  paymentConstraint: "ANY" | "UPI_ONLY" | "COD_ALLOWED";
}

export interface BillBreakdown {
  itemSubtotal: number;
  packagingFee: number;
  deliveryFeeBase: number;
  ecoSaverDiscount: number;
  swiggyOneWaiver: number;
  netDeliveryFee: number;
  platformFee: number;
  couponDiscount: number;
  studentExtraDiscount: number;
  foodGst: number;
  platformGst: number;
  deliveryGst: number;
  totalTaxes: number;
  grossWithoutDiscounts: number;
  netPayable: number;
  effectiveSavings: number;
  savingsPercent: number;
}

export interface ScoreBreakdown {
  bayesianRating: number;
  qualityScore: number;           // 0..100 (weight 50%)
  budgetUtilizationScore: number; // 0..100 (weight 30%)
  discountEfficiencyScore: number;// 0..100 (weight 20%)
  compositeScore: number;         // 0..100 final rank key
  explanationTags: string[];      // e.g. ["Top Rated 4.4★", "97% Budget Fit", "Saves ₹85"]
}

export type SortMode = "CHEAP_TO_MAX" | "SMART_RANK" | "MAX_NEAR_CAP";
export type StoreCountFilter = "ALL" | "SINGLE_STORE" | "MULTI_STORE";
export type PriceTierLabel = "LOWEST_COST" | "MID_RANGE" | "NEAR_BUDGET_MAX";

export interface CartLeg {
  legIndex: number;
  restaurantId: string;
  restaurantName: string;
  cuisines: string[];
  locality: string;
  distanceKm: number;
  etaMins: number;
  restaurantRating: number;
  ratingCount: number;
  bayesianRating: number;
  is99StoreMatch: boolean;
  items: CartLineItem[];
  appliedCoupon: AppliedCouponInfo | null;
  availableCouponsEvaluated: number;
  bill: BillBreakdown;
  pricingStatus: PricingVerificationStatus;
  exceedsSafetyCap: boolean;
}

export interface RankedCartResult {
  cartCandidateId: string;
  rank: number;
  isSplitCart: boolean;
  legs: CartLeg[];
  priceTier?: PriceTierLabel;
  restaurantId: string;
  restaurantName: string;
  cuisines: string[];
  locality: string;
  distanceKm: number;
  etaMins: number;
  restaurantRating: number;
  ratingCount: number;
  is99StoreMatch: boolean;
  items: CartLineItem[];
  appliedCoupon: AppliedCouponInfo | null;
  availableCouponsEvaluated: number;
  bill: BillBreakdown;
  score: ScoreBreakdown;
  pricingStatus: PricingVerificationStatus;
  priceLockExpiresAt: string; // ISO timestamp (+5 mins)
  rescueHint?: string;        // populated for near-misses (e.g. "Switch to Swiggy One to hit ₹192.40")
}

export interface DineoutComparisonCard {
  restaurantId: string;
  restaurantName: string;
  locality: string;
  distanceKm: number;
  walkTimeMins: number;
  rating: number;
  ratingCount: number;
  cuisines: string[];
  matchedDishes: Array<{ name: string; price: number }>;
  dineoutOfferTitle: string;     // e.g. "25% Off Total Bill (Dineout + Student Rewards)"
  estimatedBaseTotal: number;
  estimatedDiscount: number;
  estimatedGst: number;
  estimatedNetPayable: number;
  savingsVsBestDelivery: number; // positive if cheaper than Rank #1 delivery
  ratingDeltaVsBestDelivery: number;
  triggerReason: "LOWER_PRICE" | "HIGHER_QUALITY" | "BOTH";
  nextAvailableSlot?: {
    slotId: string;
    itemId: string;
    displayTime: string;
    reservationTime: string;
    isFree: boolean;
  };
  directionsUrl: string;
}

export interface McpTraceEvent {
  id: string;
  timestamp: string;
  server: "swiggy-food" | "swiggy-dineout" | "trueprice-engine";
  toolName: string;
  mode: DataSourceMode;
  durationMs: number;
  status: "OK" | "ERROR" | "CACHED";
  summary: string;
  argsPreview: Record<string, unknown>;
  resultPreview?: Record<string, unknown>;
}

export interface TruePriceSearchResponse {
  requestId: string;
  computedAt: string;
  priceLockExpiresAt: string;
  intent: ParsedBudgetIntent;
  results: RankedCartResult[];
  nearMisses: RankedCartResult[];
  dineoutComparison: DineoutComparisonCard | null;
  dineoutSkippedReason?: string;
  mcpTrace: McpTraceEvent[];
  meta: {
    totalRestaurantsScanned: number;
    totalCartPairsEvaluated: number;
    rejectedOverBudgetCount: number;
    totalDurationMs: number;
    mode: DataSourceMode;
  };
}
```

---

## 4. API Surface Contract (`apps/api`)

| Method & Path | Purpose | Request / Response |
| :--- | :--- | :--- |
| `GET /api/health` | Service status, active mode, Swiggy OAuth session status | `{ ok, oauthConnected, servers: { food, dineout } }` |
| `GET /api/auth/swiggy/start` | Initiates OAuth 2.1 + PKCE flow to `mcp.swiggy.com/auth/authorize` | Redirects browser or returns `{ authorizeUrl }` |
| `GET /api/auth/swiggy/callback` | Exchanges authorization code + PKCE `code_verifier` for tokens | Stores token securely, redirects to frontend `/?auth=connected` |
| `POST /api/auth/swiggy/logout` | Clears local session tokens (and calls `POST /auth/logout` in Live mode) | `{ ok: true }` |
| `GET /api/trueprice/addresses` | Fetches saved Swiggy delivery addresses (`get_addresses`, 10/page, recency-sorted, coordinates stripped) | Query: `mode, page?` → `AddressListResponse` |
| `POST /api/trueprice/addresses` | Creates a new Swiggy delivery address (`create_address`, server-side geocoded, returns `addressId` directly) | Body: `{ mode, address: CreateAddressInput }` → `CreateAddressResponse` (or HTTP `422` on `ExpectedBusinessError`) |
| `DELETE /api/trueprice/addresses/:addressId` | Permanently deletes a saved Swiggy address (`delete_address` — gated!) | Body: `{ mode, userConfirmed: true }` → `{ ok: true, deletedAddressId }` |
| `POST /api/trueprice/search` | Synchronous full TruePrice pipeline | Body: `{ query, context, intentOverride? }` → `TruePriceSearchResponse` |
| `POST /api/trueprice/search/stream` | **SSE Streaming pipeline** (recommended for UI) | Emits `step` events (`INTENT_PARSED`, `DISCOVERING_MENUS`, `PAIRING_CARTS`, `OPTIMIZING_COUPONS`, `CHECKING_DINEOUT`, `RANKING_COMPLETE`) + final `result` payload |
| `POST /api/trueprice/cart/load` | One-tap pre-built cart load (`update_food_cart` + `apply_food_coupon` + `get_food_cart`) | Body: `{ cartCandidateId, restaurantId, restaurantName, items, couponCode, context }` → Authoritative cart + live bill + `priceLockExpiresAt` |
| `POST /api/trueprice/order/confirm` | Explicit human-confirmed checkout (`place_food_order` — gated!) | Requires `userConfirmed: true`, checks `to_pay <= 1000`, returns order confirmation or UPI intent/QR |
| `GET /api/trueprice/dineout/slots` | Fetches live free slots via `get_available_slots` | Query: `restaurantId, lat, lng` → Available IST slots |
| `POST /api/trueprice/dineout/book` | Explicit human-confirmed table booking (`book_table` — gated!) | Requires `userConfirmed: true`, exact `slotId`, `itemId`, `reservationTime`, `guestCount` |
| `GET /api/sandbox/presets` | Returns campus demo prompts and location presets | Used by quick-prompt chips in UI |

---

## 5. Price-Lock & Staleness Design
- Every `TruePriceSearchResponse` attaches a **5-minute Price-Lock window** (`computedAt` + 300s).
- In the UI, a subtle live countdown (`Quote refreshed 00:42 ago • Valid ~4m 18s`) builds trust without implying Swiggy permanently freezes third-party restaurant menu prices.
- If a user clicks **"Load Pre-Built Cart"** after 5 minutes, the backend automatically re-verifies live cart pricing via `get_food_cart` and highlights any `±₹` delta transparently before checkout confirmation.

---

## 6. Dual-Location Coordination (Food `addressId` vs. Dineout `lat/lng`)
Swiggy's two MCP servers handle location differently:
- **Swiggy Food MCP (`get_addresses`):** Returns saved Swiggy delivery addresses (`id`, `addressLine`, `addressCategory`, `addressTag`, `phoneNumber`, and `resolution.defaultAddressId`) with **raw `latitude` and `longitude` intentionally stripped**. All authenticated Food calls (`search_restaurants`, `search_menu`, `update_food_cart`, `fetch_food_coupons`, `apply_food_coupon`, `get_food_cart`, `place_food_order`) consume `addressId`.
- **Swiggy Dineout MCP (`search_restaurants_dineout`, `get_restaurant_details`, `get_available_slots`, `book_table`):** Does not consume saved address IDs; it strictly requires numeric `latitude` and `longitude`.
- **TruePrice Coordination Pattern:**
  1. When `mode === "LIVE_MCP"` and OAuth is connected, the frontend automatically calls `GET /api/trueprice/addresses`, populates the `TopUtilityBar` dropdown with the user's real Swiggy addresses, and selects `defaultAddressId` as `userContext.addressId`.
  2. If `pagination.total === 0` (or the user clicks **"+ Add New Swiggy Address"**), the user submits their address directly in-app via `POST /api/trueprice/addresses` (`create_address`), which returns the new `addressId` immediately without needing an app handoff or a redundant `get_addresses` call.
  3. In parallel, Dineout coordinates (`userContext.latitude`, `userContext.longitude`) are sourced from browser geolocation (`navigator.geolocation.getCurrentPosition`, with user permission) and cleanly fall back to the active campus preset coordinates if geolocation is declined or unavailable.
