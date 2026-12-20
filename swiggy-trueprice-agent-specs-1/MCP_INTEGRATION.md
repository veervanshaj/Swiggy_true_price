# MCP_INTEGRATION.md — Authoritative Swiggy Food & Dineout MCP Spec

## 1. Official Swiggy MCP Server Endpoints & Protocol
Swiggy exposes hosted **Streamable HTTP** MCP servers (no local stdio binary required):

| Service | Endpoint URL | Transport | Tools Count |
| :--- | :--- | :--- | :---: |
| **Swiggy Food MCP** | `https://mcp.swiggy.com/food` | Streamable HTTP (JSON-RPC 2.0 over HTTPS) | 20 |
| **Swiggy Dineout MCP** | `https://mcp.swiggy.com/dineout` | Streamable HTTP (JSON-RPC 2.0 over HTTPS) | 11 |

### Session Handshake (via `@modelcontextprotocol/sdk`)
Use `StreamableHTTPClientTransport` from `@modelcontextprotocol/sdk/client/streamableHttp.js` with `Authorization: Bearer <access_token>` header:
1. `initialize` → negotiates protocol version & capabilities.
2. `notifications/initialized` → confirms readiness.
3. `tools/list` → dynamically inspects tools authorized for the user session.
4. `tools/call` → invokes tool; **always read `result.structuredContent` for structured data** (`result.content` holds a human-readable summary for models to relay—do NOT blindly parse `result.content[0].text` as JSON unless inspecting legacy/fallback text envelopes).

---

## 2. Authentication — OAuth 2.1 with PKCE
Swiggy MCP requires **OAuth 2.1 + PKCE** with Dynamic Client Registration and RFC 8414 discovery (`/.well-known/oauth-authorization-server`):

1. **PKCE Generation:**
   - `codeVerifier`: 32 random bytes, `base64url` encoded.
   - `codeChallenge`: `SHA-256(codeVerifier)`, `base64url` encoded (`code_challenge_method=S256`).
2. **Dynamic Client Registration (RFC 7591):**
   - Register automatically via `POST https://mcp.swiggy.com/auth/register` (no pre-assigned static `client_id` required for local prototyping on `http://localhost`; cache the issued `client_id` in session storage).
3. **Authorization Redirect:**
   - Redirect user to `https://mcp.swiggy.com/auth/authorize` with `response_type=code`, `client_id`, `redirect_uri=http://localhost:3001/api/auth/swiggy/callback` (exact match, no wildcards), `code_challenge`, `code_challenge_method=S256`, `state`, and `scope=mcp:tools` (v1 scopes are server-level: `mcp:tools`, `mcp:resources`, `mcp:prompts`).
4. **Token Exchange & Logout:**
   - `POST https://mcp.swiggy.com/auth/token` with `{ grant_type: "authorization_code", code, code_verifier, redirect_uri }`.
   - `POST https://mcp.swiggy.com/auth/logout` to revoke the session cleanly.
   - **Token Lifetimes:** Access token = **5 days**; Refreshed token = **30 days** from each refresh; User session = **30 days** idle sliding; Authorization code = **120 seconds** single-use.
5. **Proactive Refresh:**
   - Store `expires_at = Date.now() + expires_in * 1000`.
   - Proactively refresh (`grant_type: "refresh_token"`) when `<= 60 seconds` remain. On HTTP `401`, always try refresh once before re-authorizing.
   - Never log tokens to console or commit to git. Encrypt at rest in `.trueprice_session.enc` (AES-256-GCM using `SESSION_SECRET`) or keep in memory.
5. **Guest / Unauthenticated Discovery Note:**
   - Coordinate-based read-only lookups (`search_menu` with `latitude`/`longitude`, `search_restaurants_dineout`) support guest coordinates, whereas `get_addresses`, `update_food_cart`, `fetch_food_coupons`, `apply_food_coupon`, `get_food_cart`, and `place_food_order` require an authenticated OAuth session.

---

## 3. Exact Swiggy Tool Registry Used by TruePrice

### A. Swiggy Food MCP (`POST https://mcp.swiggy.com/food`)
| Tool Name | Stage | Mutating? | TruePrice Usage & Parameter Contract |
| :--- | :---: | :---: | :--- |
| `get_addresses` | Discover | No | `{ page? }` — Fetch user's saved Swiggy addresses (`addresses[]` with `id`, `addressLine`, `phoneNumber`, `addressCategory`, `addressTag`; `resolution.defaultAddressId`; `pagination` at 10/page; recency-sorted; **coordinates stripped**). Never call for guest sessions. |
| `create_address` | Discover | **Yes** | `{ fullAddress, addressLine, addressLine2?, locality, city, postalCode, addressCategory (HOME\|WORK\|OFFICE\|FRIENDS_AND_FAMILY\|OTHER), addressTag?, userName, userPhone, receiverName?, receiverPhone? }` — GA for all authenticated users (no whitelist). **Omit `latitude`/`longitude`** so Swiggy geocodes server-side. Returns new `addressId` directly (use immediately without re-calling `get_addresses`). If geocoder fails, returns `ExpectedBusinessError` — surface to user to edit address instead of retrying blindly. |
| `delete_address` | Discover | **DESTRUCTIVE** | `{ addressId }` — Permanently deletes a saved delivery address. **HARD GUARD:** Always confirm with the user via explicit confirmation modal before invoking; cannot be undone. |
| `search_restaurants` | Discover | No | `{ addressId, query }` — filter strictly to `availabilityStatus === "OPEN"`. Capture `id`, `name`, rating, distance, ETA. |
| `search_menu` | Discover | No | `{ query, addressId \| (latitude, longitude), veg: 0 \| 1, offset, restaurantIdOfAddedItem? }` — returns `MenuItemSummary[]` (`menu_item_id`, `restaurant_id`, `price`, `isVeg`, `inStock`, `variations`, `addons`). **Note:** `veg=1` for veg-only; `veg=0` for mixed (post-filter `!isVeg` for non-veg requests). |
| `get_restaurant_menu` | Discover | No | `{ addressId, restaurantId }` — returns paginated `categories` (flat `items` OR nested `subcategories[].items`). Used to find missing side/drink pairings at high-rated candidate restaurants. |
| `update_food_cart` | Cart | **Yes** | `{ addressId, restaurantId, restaurantName, cartItems: [{ menu_item_id, quantity, variation_id?, addons? }] }` — **Replaces entire cart; changing restaurant flushes previous cart.** Must run inside `CartSessionLock`. |
| `fetch_food_coupons` | Cart | No | `{ addressId }` — returns eligible coupon sections (`coupons[].id` is the exact `couponCode`, check `c.applicable === true`). Note: COD path only surfaces COD-valid coupons; UPI unlocks online coupons. |
| `apply_food_coupon` | Cart | **Yes** | `{ couponCode, addressId }` — applies highest-savings coupon to current cart. |
| `get_food_cart` | Cart | No | `{ addressId, restaurantName }` — returns authoritative bill breakdown (`pricing.to_pay`, item total, packaging, delivery fee, platform fee, taxes, applied discount). |
| `flush_food_cart` | Cart | **Yes** | `{}` — clears cart explicitly when resetting session. |
| `get_payment_options` | Payment | No | Fetches live UPI / Cash payment methods for loaded cart. |
| `place_food_order` | Order | **DESTRUCTIVE** | `{ addressId, paymentMethod }` — **HARD GUARD:** Only after explicit user confirmation modal AND `pricing.to_pay <= 1000`. **NEVER auto-retry on 5xx**; check `get_food_orders` first! |

### B. Swiggy Dineout MCP (`POST https://mcp.swiggy.com/dineout`)
| Tool Name | Stage | Mutating? | TruePrice Usage & Parameter Contract |
| :--- | :---: | :---: | :--- |
| `search_restaurants_dineout` | Find | No | `{ query, latitude, longitude }` — Dineout does NOT use saved address lookup; always pass coordinates. Returns `id`, `name`, `cuisine`, `locality`, `rating`, `costForTwo`, `availableDeals`. |
| `get_restaurant_details` | Find | No | `{ restaurantId, latitude, longitude }` — returns exact address, timings, amenities, deals, and menu metadata. Keep originating search `lat/lng`. |
| `get_available_slots` | Reserve | No | Fetches bookable IST time slots; filter `availableInventory > 0 && deals.some(d => d.isFree && !d.soldOut)`. |
| `book_table` | Reserve | **DESTRUCTIVE** | `{ restaurantId, slotId, itemId, reservationTime, guestCount, latitude, longitude }` — **HARD GUARD:** Explicit confirmation required. Never auto-retry on 5xx; check `get_booking_status` first. |
| `get_booking_status` | Manage | No | `{ orderId }` — verifies reservation confirmation number and restaurant location. |

---

## 4. CartSessionLock (Solving Single-Restaurant Cart Contention)
Implement `apps/api/src/mcp/cartSessionLock.ts`:
- Keyed by `sessionId` (FIFO async promise mutex).
- Guarantees that only **one** `update_food_cart → fetch_food_coupons → apply_food_coupon → get_food_cart` sequence executes at a time per user.
- **Stage 2 Probing Budget:** Cap live probing at `maxProbes = userContext.autoVerifyTopN` (default `0` for instant Stage 1 + on-demand Stage 2 on card click; optionally `2` in Live Auto-Verify mode).
- Always record a `McpTraceEvent` for every lock acquisition and MCP call so the UI Inspector visualizes exact execution timing.

---

## 5. Error Classification & Retry Policy (Per Swiggy Builders Docs)
Swiggy MCP emits uniform tool failures: `{ success: false, error: { message, reportId?, reportHint? } }` plus HTTP/JSON-RPC status codes:

| Error Class | Detection Signal | Required Action |
| :--- | :--- | :--- |
| **Auth Expired** | HTTP `401` or JSON-RPC `-32001` | Attempt single `refresh_token` exchange; retry call once. If refresh fails, emit `AUTH_REQUIRED` to frontend. |
| **Session Revoked** | HTTP `419` | Clear stored tokens; trigger fresh OAuth 2.1 + PKCE login. |
| **Bad Input** | HTTP `400` / `Invalid ...` / `Missing ...` | Do NOT retry. Log structured validation error; check ID pairing. |
| **Rate Limited** | HTTP `429` or JSON-RPC `-32000` | Exponential backoff with jitter (500ms → 1s → 2s → 4s → 8s, max 5 retries) for READ tools only. |
| **Upstream Timeout / 5xx** | HTTP `502`/`503`/`504` | Exponential backoff (max 5 retries) for READ tools. **ZERO RETRIES** for `place_food_order` or `book_table` (check `get_food_orders` / `get_booking_status` instead). |
| **Domain Failure** | HTTP `200` with `success: false` | Terminal (e.g., item out of stock, restaurant closed, slot unavailable, MOV not met). Skip candidate gracefully and record trace note. |

---

## 6. Dual-Mode Provider Interface (`ISwiggyMcpProvider`)
Both `LiveSwiggyMcpProvider` and `CampusSandboxMcpProvider` implement the **exact same TypeScript interface**:

```typescript
export interface ISwiggyMcpProvider {
  readonly mode: DataSourceMode;
  getAddresses(page?: number): Promise<AddressListResponse>;
  createAddress(input: CreateAddressInput): Promise<CreateAddressResponse>;
  deleteAddress(addressId: string): Promise<{ ok: boolean; deletedAddressId: string }>;
  searchRestaurants(params: { query: string; addressId?: string; lat: number; lng: number }): Promise<RestaurantSummary[]>;
  searchMenu(params: { query: string; addressId?: string; lat: number; lng: number; vegOnly?: boolean; restaurantId?: string }): Promise<MenuItemSummary[]>;
  getRestaurantMenu(params: { restaurantId: string; addressId?: string }): Promise<MenuItemSummary[]>;
  probeLiveCart(params: {
    addressId: string;
    restaurantId: string;
    restaurantName: string;
    cartItems: CartLineItem[];
    paymentMode: PaymentMode;
    preferredCouponCode?: string;
  }): Promise<{
    appliedCoupon: AppliedCouponInfo | null;
    authoritativeBill: BillBreakdown;
    rawCartId?: string;
  }>;
  placeFoodOrder(params: { addressId: string; paymentMethod: "Cash" | "UPI"; expectedTotal: number }): Promise<{ orderId: string; status: string }>;
  searchDineout(params: { query: string; lat: number; lng: number }): Promise<DineoutVenueSummary[]>;
  getDineoutDetails(params: { restaurantId: string; lat: number; lng: number }): Promise<DineoutVenueDetail>;
  getDineoutSlots(params: { restaurantId: string; lat: number; lng: number }): Promise<DineoutSlot[]>;
  bookDineoutTable(params: { restaurantId: string; slotId: string; itemId: string; reservationTime: string; guestCount: number; lat: number; lng: number }): Promise<{ orderId: string; status: string }>;
}
```

**Why this matters for Food for Thought 2.0:**
- During live demo recording or off-hours judge review (e.g., 1:00 AM when campus restaurants are closed), **Campus Sandbox Mode** exercises the **entire** TruePrice orchestrator, pairing algorithm, coupon optimizer, composite ranker, Dineout comparator, and MCP Trace Inspector identically to Live MCP mode.
- Flipping the top-bar toggle to **Live Swiggy MCP** switches only the provider adapter to `mcp.swiggy.com/food` + `mcp.swiggy.com/dineout` via OAuth 2.1!
