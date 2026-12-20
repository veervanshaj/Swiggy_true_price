# UI_UX_SPECIFICATION.md — Swiggy TruePrice (Enhanced)

## 1. Visual Philosophy & Anti-Slop Rules
TruePrice must look like an **authentic, shipping Swiggy consumer product feature** — NOT a generic AI chatbot wrapper.
- **DO:** Clean white cards (`#FFFFFF`) on warm neutral canvas (`#F8F9FA`), Swiggy Orange (`#FC8019`) strictly for primary CTAs and active brand accents, Savings Green (`#1BA672`) for discount badges and verified totals, Dineout Deep Plum (`#5D1049`) for walk-in cards, crisp 1px borders (`#E9ECEF`), tabular numbers (`font-variant-numeric: tabular-nums`) on all rupee figures.
- **DO NOT:** Dark neon gradients, glowing cyan boxes, cluttered wall-of-text LLM chat bubbles, fake stock food illustrations, or multi-column enterprise dashboard clutter.

---

## 2. Design Tokens
```css
:root {
  --swiggy-orange: #FC8019;
  --swiggy-orange-hover: #E56D0B;
  --swiggy-orange-soft: #FFF4EC;
  --savings-green: #1BA672;
  --savings-green-soft: #ECFDF5;
  --dineout-plum: #5D1049;
  --dineout-plum-soft: #FDF2F8;
  --canvas-bg: #F8F9FA;
  --surface-card: #FFFFFF;
  --border-subtle: #E8EAED;
  --ink-primary: #1C1C1C;
  --ink-secondary: #535665;
  --ink-muted: #7E808C;
  --danger-red: #E23744;
  --radius-card: 16px;
  --radius-pill: 9999px;
}
```
- **Typography:** `Plus Jakarta Sans` (headings & UI), `Inter` (body), `JetBrains Mono` (rupee amounts, coupon codes, price-lock timer, MCP JSON trace).

---

## 3. Responsive Layout Architecture

### Default Consumer View (Mobile-First & Centered Desktop `max-w-3xl`)
Clean single-column discovery flow that feels native inside Swiggy Student Rewards.

### Studio Demo Mode (`Inspector Open` — Desktop Split `64% / 36%`)
A single subtle header pill (`MCP Inspector` — shortcut `I`) slides open a sleek right-hand engineering drawer showing:
1. **Live Swiggy MCP Tool Calls** (`search_menu`, `get_restaurant_menu`, `search_restaurants_dineout`, `update_food_cart`, `fetch_food_coupons`, `apply_food_coupon`, `get_food_cart`) with latency (`ms`) and expandable JSON preview.
2. **Composite Score Formula Breakdown** for the selected/hovered card (Quality 50% + Budget Utilization 30% + Discount Efficiency 20%).
3. **Demo Controls** (toggle Weather: `Clear / Rainy / Late Night`, toggle `Swiggy One`, toggle `Eco Saver`, toggle `Sandbox / Live MCP`).

*Why this wins the 30% Prototype Demo:* Judges see a pristine consumer Swiggy experience on the left AND verifiable live MCP orchestration + math transparency on the right!

---

## 4. Component Hierarchy & Screen-by-Screen Details

### Component 1: Top Utility Bar (Sticky, 56px)
- Left: Swiggy TruePrice wordmark + compact `Student Rewards Verified` green pill + **Swiggy Address Picker Dropdown**:
  - **In Sandbox Mode:** Lists campus presets (`Chitkara University Gate 1`, `Panjab University Hostel Block`) plus any addresses added during the demo session.
  - **In Live MCP Mode (Authenticated):** Automatically calls `GET /api/trueprice/addresses` on connect, displays the user's real Swiggy saved addresses (`addressCategory` badge + truncated `addressLine`), preselects `defaultAddressId`, supports `Load more` pagination when `hasMore === true`, and includes a **"+ Add New Swiggy Address"** button opening `AddressPickerModal` (`create_address`).
  - **Address Creation UX Rules:** Ask the user only for `Full Address`, `Name`, `Phone`, `Category` (`Home / Work / Office / Friends & Family / Other`), and optional `Tag`. Parse `addressLine`, `locality`, `city`, `postalCode` automatically in the form/helper — **never ask the user for latitude/longitude** (Swiggy geocodes server-side). If Swiggy returns `ExpectedBusinessError`, display an inline red banner asking the user to refine the address.
  - **Address Deletion Guard:** Deleting an address from the picker requires a confirmation dialog (`"Delete [addressLine] permanently? This cannot be undone."`).
  - **Mobile Controls Strip (`< lg`):** Responsive second compact header row keeps `Eco Saver`, `Local MCP | Live`, and `Swiggy Auth [Logout]` accessible on narrow screens.
- **Live MCP Honesty:**
  - `studentRewardsVerified` defaults to `false` when switching to `LIVE_MCP` (toggleable in MCP Inspector).
  - Stage 1 unchecked live cards label `"Before live coupons (checked on Load Cart)"`.
  - Dineout shows a coordinate mismatch warning when `LIVE_MCP` uses campus preset `lat/lng` instead of Browser GPS.
  - `McpInspectorDrawer` includes an `autoVerifyTopN` (`0 | 1 | 2`) selector defaulting to `0` with a rate-limit warning tooltip.
  - `CartCheckoutSheet` renders live payment methods from `get_payment_options`, surfaces `modifier_issue` customization warnings, blocks checkout if Live `addressId` is missing, and provides **Check Recent Orders** (`get_food_orders`) after ambiguous order errors.
- Right: Compact toggle switches:
  - `Eco Saver` (default ON — green leaf icon)
  - `Swiggy One` (toggleable ON/OFF — instantly recalculates or re-queries to show Near-Miss rescue!)
  - `Sandbox | Live MCP` pill (clicking `Live MCP` checks `/api/health`; if unauthenticated, opens OAuth 2.1 Connect Swiggy modal)
  - `MCP Inspector` toggle button.

### Component 2: Conversational TruePrice Prompt Box
- Hero headline (concise, 1 line): **"Tell us what you're craving & your final budget."**
- Single prominent search input with ₹ badge and orange Submit button:
  - Placeholder: `Try "veg pizza and fries under ₹200"`
- **6 One-Tap Quick-Prompt Chips** directly underneath:
  1. `🍕 Veg pizza & fries under ₹200`
  2. `🍗 Chicken biryani & coke under ₹220`
  3. `🌯 Paneer roll & cold coffee under ₹160`
  4. `🍔 2 veg burgers & fries under ₹250`
  5. `🌯 Roll & pizza under ₹250` *(demonstrates 1-store + 2-store split carts across Cheap → Max)*
  6. `🍣 Sushi & matcha under ₹150` *(tests graceful zero-result handling without fake suggestions)*
- **Parsed Intent Pills Bar** (appears immediately after parsing):
  - `[🍕 Pizza ×1]` `[🍟 Fries ×1]` `[₹ ≤ ₹200 All-In]` `[🟢 Veg Only]` `[UPI]`
  - Clicking the budget pill allows quick `±₹20` adjustment; clicking `UPI / COD` flips payment coupon compatibility live.

### Component 3: Live SSE Thinking Stepper
Compact animated status strip during the 1–3s search pipeline (collapses automatically once results arrive):
- `✓ Parsed 2 items & ₹200 cap` → `✓ Scanned 8 open campus menus` → `✓ Tested 14 coupons & Eco Saver` → `✓ Checked nearby Dineout venues`

### Component 4: Results Header, Cheap → Max Ladder & Best Pick Banner
- Left: `N options under ₹Cap` + store breakdown (`X 1-store • Y split`).
- Right: Live Price-Lock freshness badge (`Price-Lock 4:58`).
- Quick Controls:
  - Sort pills: `Cheap → Max` (Default, ascending `netPayable`), `Smart Quality Rank`, `Max Near Cap`.
  - Store-count filter pills: `All` | `1-Store` | `2+ Stores`.
- **Pinned `TruePrice Best Pick` Callout:** Even in default `Cheap → Max` view, pins a compact callout highlighting the top Bayesian Quality + Budget Fit option (`bestSmartPickCartId`) with 1-tap load.

### Component 5: Ranked TruePrice Delivery Card (`RankedCartCard`)
Every card is scannable in 2 seconds:
- **Top Strip (`TruePrice Best Pick` gets orange accent border + `TRUEPRICE BEST PICK` badge; `Option #1` is cheapest in default `Cheap → Max` view):**
  - `Option #N`, Price Tier badge (`Lowest Cost` | `Mid-Range` | `Near Budget Max`), store count badge (`1-Store Cart` | `N-Store Split • N Checkouts`).
  - Restaurant Name, Rating Pill (`★ 4.4 (1.4k)`), ETA (`28 mins • 1.8 km`, `(parallel)` for split carts), `Live Cart Verified`, `Estimated All-In`, or `Before Live Coupons` micro-badge.
  - **Right-Aligned Hero Price Block:**
    - Strikethrough gross price: `₹280`
    - Bold final payable: **`₹194.87`** (`ALL-IN`)
    - Green savings chip: `Save ₹85.30`
- **Bundled Items Strip:**
  - Veg/Non-Veg indicator dot + Exact paired items (`1× Margherita Personal Pizza (₹139) + 1× Peri-Peri Fries (₹69)`), `Leg 1/2` per-store strips for split carts, or `COMBO` tag when matched to a single combo SKU.
- **Auto-Applied Coupon & Score Mini-Row:**
  - Green ticket pill: `CAMPUS70 (-₹70)` + `Eco Saver (-₹10)` (or `"Before live coupons (checked on Load Cart)"` when live Stage 1 coupons haven't been checked yet).
  - Right: Compact `Smart Score: 83.2/100` pill (expands quality/budget-fit/discount bars on click; notes `-4 split` for multi-store carts).
- **Expandable "Exact Bill Breakdown" Accordion:**
  - Item Subtotal, Restaurant Packaging, Delivery Fee (showing Eco Saver / Swiggy One deduction), Platform Fee, Taxes & GST (5% food + 18% fee GST), Auto-Applied Coupon → **Net Payable Total**.
- **Primary Action Footer:**
  - Full-width Swiggy Orange CTA: **`Load Pre-Built Cart • ₹194.87 →`**

### Component 6: Side-by-Side Swiggy Dineout Walk-In Card (`DineoutAlternativeCard`)
Positioned prominently right below Rank #1 (or side-by-side on wider viewports) with Dineout Deep Plum (`#5D1049`) header strip:
- Header badge: **`SWIGGY DINEOUT WALK-IN • 600m (8 min walk)`**
- Trigger highlight pill: **`₹15.32 Cheaper & +0.1★ Higher Rated`**
- Restaurant: `The Crust Patio` (`★ 4.5 • 1.1k ratings`)
- Dishes matched: `Wood-Fired Margherita (₹149) + Cajun Fries (₹79)`
- Pricing breakdown: `₹228 Base - ₹57 (25% Dineout + Student Offer) + ₹8.55 GST` = **`₹179.55 All-In`** (`₹0 Delivery • ₹0 Packaging • ₹0 Platform Fee`)
- Dual CTAs: **`Book Free Slot (7:30 PM)`** (primary plum button) + **`Directions`** (secondary outline button).
- **Live Swiggy Offer-Based Card (`LIVE_OFFER_ESTIMATE`):** When Swiggy Dineout search returns no `menuItems[]` or `slots[]`, renders real `costForTwo`, offer title, rating, distance, coordinate mismatch banner (if non-GPS), and `"Check Free Slots"` / `"Directions"` — without inventing dish prices or fake 20% discounts.
- *Weather/Late-Night Handling:* When weather is set to `RAINY` or `LATE_NIGHT`, Dineout card is gracefully suppressed and replaced with a 1-line note: `"Dineout walk-in hidden due to rain/late hour — showing delivery options only."`

### Component 7: Near-Miss Rescue Section (Collapsible)
- Collapsed pill below valid results: `1 higher-rated option slightly over ₹200 (+₹14.82)` — expands to show **Domino's Pizza (4.5★)** at `₹214.82` with an interactive 1-click rescue pill: **`Try with Swiggy One → Drops to ₹192.40`**.
- When **zero** valid carts fit (e.g., `"sushi and matcha under ₹150"`), automatically expands with clear explanation and nearest valid alternatives + quick budget bump button (`Bump budget to ₹240`).

### Component 8: One-Tap Pre-Built Cart & Resilient Sequential Multi-Leg Checkout (`CartCheckoutSheet`)
Triggered when clicking **`Load Pre-Built Cart`** or **`Load N-Store Split Cart`**:
1. Executes legs **strictly sequentially** inside `CartSessionLock` (`update_food_cart → fetch_food_coupons → apply_food_coupon → get_food_cart` per leg).
2. Displays authoritative cart confirmation per leg: items loaded (with selected variant label), exact applied coupon code, `modifier_issue` customization warning (if returned), live `to_pay` total, 5-minute countdown timer, and live Payment Methods returned by `get_payment_options` (`UPI`, `Cash on Delivery`, `SwiggyPay` when eligible).
3. **Resilient Multi-Leg Tracking:** After Leg 1 is verified/confirmed, tracks `remainingBudget = budgetCapInr - spentSoFar`, surfaces any live `±₹` price delta on Leg 2 before confirmation, and provides a **`Skip Leg`** button if Leg 2 goes out of stock or exceeds `remainingBudget`.
4. **Safety Confirmation Gate & Recovery:** Rejects missing `addressId` in `LIVE_MCP` (`400 ADDRESS_REQUIRED`), requires explicit human confirmation checkbox **per leg** with zero automatic retries on `place_food_order`, enforces per-leg ₹1,000 Builders Club safety cap, and offers **"Check Recent Orders"** (`get_food_orders`) after ambiguous order errors.
