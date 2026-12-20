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
│  1. IntentParser (Cached Gemini 2.5 Flash + Compound-Safe Rules)           │
│  2. Balanced Sequential/Parallel Discovery (selectBalancedRestaurantIds)   │
│  3. Multi-Item & Split-Cart Pairer (Combo SKU + 1-Store + 2-3 Store Legs)  │
│  4. Stage 1: Local TruePrice Estimator + Auto-Coupon Optimizer (Fast)      │
│  5. Stage 2: Mutex-Serialized Live Cart Verifier (autoVerifyTopN = 0 def.) │
│  6. Composite Ranker + Honest Live Offer-Based Dineout Comparator          │
│  7. Price-Lock Manager (5-Min Quote Cache + RateLimitError 429 Handling)   │
└───────────────┬────────────────────────────────────────┬───────────────────┘
                │ ISwiggyMcpProvider Interface           │
    ┌───────────▼──────────────────┐        ┌────────────▼───────────────────┐
    │   LIVE SWIGGY MCP PROVIDER   │        │  LOCAL STREAMABLE HTTP MCP     │
    │ • OAuth 2.1 + PKCE Manager   │        │  SERVER (apps/mcp-server:3002) │
    │ • Persistent Client Pool     │        │ • Stateless /food & /dineout   │
    │ • 180ms Polite Spacing       │        │ • Canonical shared fixtures    │
    │ • 3m/10m RAM TTL Caches      │        │ • Exact structuredContent      │
    │ • CartSessionLock (Mutex)    │        │ • Fallback: CampusSandbox      │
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

### Stage 1 — Balanced Discovery & Local Cart Assembly
- In **`LIVE_MCP` mode**, discovery runs **sequentially** with polite spacing (`180ms`) and RAM TTL caches (`10m` addresses/menus, `3m` searches) to respect Swiggy `agentgateway` limits. On `0` hits for `item.label`, TruePrice retries once with the top distinct synonym from `item.keywords`.
- **`selectBalancedRestaurantIds`** prioritizes stores overlapping 2+ dish intents, then round-robins across every intent (up to 5 stores per intent, capped at `14` live / `18` local) so Dish 1 never starves Dish 2.
- Missing dish intents are reported honestly via `meta.unmatchedIntentLabels`; `meta.suggestedBudgetBumpInr` is only populated when actual combinations were evaluated and rejected for exceeding budget.
- **`get_restaurant_menu`** requests `pageSize: 8` (Swiggy max) and merges with `search_menu` results so no discovered item is dropped.
- Live item customizations (`variations` OR `variantsV2`, `dependsOn`, `priceModel`) are resolved via `resolveDefaultItemCustomization`.

### Stage 2 — Authoritative Live Cart Verification (On-Demand Default)
- **`autoVerifyTopN` defaults to `0`** (rate-limit safe; toggleable `0 | 1 | 2` in MCP Inspector).
- Clicking **Load Pre-Built Cart** calls `POST /api/trueprice/cart/load` (requires real `addressId` in `LIVE_MCP` — returns `400 ADDRESS_REQUIRED` otherwise) inside `CartSessionLock`:
  1. `update_food_cart` (sends either `variants` or `variantsV2`, never both; captures `modifier_issue` & `valid_addons`).
  2. `fetch_food_coupons` (parses official `data.coupon_sections[].coupons[]`).
  3. `apply_food_coupon` (highest eligible coupon).
  4. `get_food_cart` (ignores `coupon_applied` when `coupon_discount === 0`).
- Checkout fetches live payment methods via `GET /api/trueprice/cart/payment-options` (`get_payment_options`) and offers **Check Recent Orders** (`GET /api/trueprice/orders` → `get_food_orders`) on ambiguous `place_food_order` failure.

### Stage 3 — Multi-Channel Dineout Comparison & Response Assembly
- Venues with `menuItems[]` and free slots (Sandbox / Local MCP) run exact dish-match comparison.
- Live Swiggy Dineout venues without `menuItems[]` use honest **`LIVE_OFFER_ESTIMATE`** cards (no fabricated dish totals or fake 20% discounts; shows `costForTwo`, real offer title, rating, distance, and live slot lookup with IST `date`).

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
  autoVerifyTopN: number;  // 0 (default, rate-limit safe), 1, or 2 in LIVE_MCP mode
  fulfillmentPreference?: "BOTH" | "DELIVERY" | "DINEOUT";
}

export interface CartAddonSelection {
  groupId: string;
  choiceId: string;
  name: string;
  price: number;
}

export interface CartVariantV2Selection {
  groupId: string;
  variationId: string;
  name?: string;
  price?: number;
}

export interface CartValidAddonGroup {
  groupId: string;
  name: string;
  minAddons?: number;
  maxAddons?: number;
  choices: Array<{ id: string; name: string; price: number }>;
}

export interface CartLineItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  isVeg: boolean;
  itemRating?: number;
  variationId?: string;
  variationGroupId?: string;
  variationLabel?: string;
  variantsV2?: CartVariantV2Selection[];
  addonIds?: CartAddonSelection[];
  hasVariants?: boolean;
  hasAddons?: boolean;
  priceModel?: "additive" | "combination";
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
  swOneRescuedTotal?: number; // populated when Swiggy One brings near-miss under cap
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
  comparisonMode?: "DISH_MATCH" | "LIVE_OFFER_ESTIMATE";
  costForTwo?: string;
  availableDeals?: string[];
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
    dealTitle?: string;
    discountPercentage?: number;
  };
  directionsUrl: string;
}

export interface PaymentMethodOption {
  id: string;
  groupName: string;
  displayName: string;
  kind?: "intent" | "qr" | "cod" | "wallet";
  paymentMethodParam: "UPI" | "Cash" | "SwiggyPay";
  intentApp?: string;
  generateUPIQR?: boolean;
  iconUrl?: string;
  enabled: boolean;
}

export interface PaymentOptionsResponse {
  allMethods: PaymentMethodOption[];
  codAvailable: boolean;
  swiggyMoneyAvailable: boolean;
  paymentAmount?: string | null;
  addressId?: string;
  source: DataSourceMode;
}

export interface FoodOrderSummary {
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantAreaName?: string;
  orderTotal: string;
  orderStatus: string;
  orderDeliveryStatus?: string;
  orderType: string;
  orderedItems: string;
  orderedTime: string;
  isActiveOrder: boolean;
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
    suggestedBudgetBumpInr?: number;
    bestSmartPickCartId?: string;
    singleStoreCount?: number;
    multiStoreCount?: number;
    unmatchedIntentLabels?: string[];
  };
}
```

---

## 4. API Surface Contract (`apps/api`)

| Method & Path | Purpose | Request / Response |
| :--- | :--- | :--- |
| `GET /api/health` | Service status, active mode, per-user Swiggy OAuth & local MCP status | `{ ok, oauthConnected, tokenExpiresInSeconds, tenantId, localMcpConnected, geminiConfigured, sessionStorageMode: "ENCRYPTED_CHUNKED_HTTPONLY_COOKIES", servers: { food, dineout, localFood, localDineout } }` |
| `GET /api/auth/swiggy/start` | Initiates OAuth 2.1 + PKCE flow to `mcp.swiggy.com/auth/authorize` | Stores PKCE state/verifier in encrypted `HttpOnly` `tp_swg_pkce` cookie; redirects or returns `{ authorizeUrl }` |
| `GET /api/auth/swiggy/callback` | Exchanges authorization code + PKCE `code_verifier` for tokens | Stores compressed, AES-256-GCM encrypted, chunked `HttpOnly` cookies (`tp_swg.n` + `tp_swg.0..7`, `≤3,600 B`/chunk); redirects to `/?auth=connected` |
| `POST /api/auth/swiggy/logout` | Clears only caller's cookies + scoped MCP caches (`clearLiveMcpCaches(scopeKey)`) and calls `POST /auth/logout` | `{ ok: true }` |
| `GET /api/trueprice/addresses` | Fetches saved Swiggy delivery addresses (`get_addresses`, 10/page, recency-sorted, coordinates stripped) | Query: `mode, page?` → `AddressListResponse` (`401 AUTH_REQUIRED` / `429 RATE_LIMITED`) |
| `POST /api/trueprice/addresses` | Creates a new Swiggy delivery address (`create_address`, server-side geocoded, returns `addressId` directly) | Body: `{ mode, address: CreateAddressInput }` → `CreateAddressResponse` (or HTTP `422` on `ExpectedBusinessError`) |
| `DELETE /api/trueprice/addresses/:addressId` | Permanently deletes a saved Swiggy address (`delete_address` — gated!) | Body: `{ mode, userConfirmed: true }` → `{ ok: true, deletedAddressId }` |
| `POST /api/trueprice/search` | Synchronous full TruePrice pipeline | Body: `{ query, context, intentOverride? }` → `TruePriceSearchResponse` |
| `POST /api/trueprice/search/stream` | **SSE Streaming pipeline** (recommended for UI) | Emits `step` events (`INTENT_PARSED`, `DISCOVERING_MENUS`, `PAIRING_CARTS`, `OPTIMIZING_COUPONS`, `CHECKING_DINEOUT`, `RANKING_COMPLETE`), final `result` payload, or `error` (`AUTH_REQUIRED` / `RATE_LIMITED` / `STREAM_ERROR`) |
| `POST /api/trueprice/cart/load` | One-tap pre-built cart load (`update_food_cart` + `fetch_food_coupons` + `apply_food_coupon` + `get_food_cart`) | Rejects missing `addressId` in `LIVE_MCP` (`400 ADDRESS_REQUIRED`); returns authoritative cart, `priceDeltaInr`, `modifierIssue?`, `validAddons?`, `priceLockExpiresAt`, `mcpTrace` |
| `GET /api/trueprice/cart/payment-options` | Fetches live payment methods (`get_payment_options`) | Query: `mode, addressId?` (`400 ADDRESS_REQUIRED` in `LIVE_MCP` if missing) → `PaymentOptionsResponse` + `mcpTrace` |
| `POST /api/trueprice/order/confirm` | Explicit human-confirmed checkout (`place_food_order` — gated!) | Requires `userConfirmed: true`, rejects `addr_campus_gate_1` in `LIVE_MCP`, supports `UPI` (`intentApp` / `generateUPIQR`), `Cash`, `SwiggyPay`; checks `expectedTotal <= 1000` |
| `GET /api/trueprice/orders` | Read-only order history (`get_food_orders`) for check-before-retry recovery | Query: `mode, addressId, activeOnly?, orderCount?` (`400 ADDRESS_REQUIRED` in `LIVE_MCP` if missing) → `{ orders, statusMessage?, mcpTrace }` |
| `GET /api/trueprice/dineout/slots` | Fetches live free slots via `get_available_slots` (passes IST `date`) | Query: `restaurantId, lat, lng, mode` → Available free slots + `mcpTrace` |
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
  3. In parallel, Dineout coordinates (`userContext.latitude`, `userContext.longitude`) are sourced from browser geolocation (`navigator.geolocation.getCurrentPosition`, auto-requested when switching to `LIVE_MCP`) and cleanly fall back to the active campus preset coordinates if declined or unavailable. Whenever `mode === "LIVE_MCP"` and `dineoutCoordSource !== "GPS"`, both `TopUtilityBar` and `DineoutAlternativeCard` display a coordinate mismatch warning.
  4. Switching to `LIVE_MCP` also defaults `studentRewardsVerified` to `false` (still toggleable inside the MCP Inspector) so live totals never assume unverified student perks.
