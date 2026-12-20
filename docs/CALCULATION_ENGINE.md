# CALCULATION_ENGINE.md — Mathematical Specification & Verified Benchmarks

Every calculation in this document MUST live in `packages/shared/src/engine/` as pure, deterministic, zero-side-effect TypeScript functions covered by Vitest unit tests.

---

## 1. Upfront Checkout-Inclusive Delivery Bill Formula
Models Swiggy India's checkout cost structure transparently before a user ever opens a cart.

### Inputs
- `itemSubtotal`: $\sum_i (\text{unitPrice}_i + \sum \text{addonPrice}) \times \text{qty}_i$
- `packagingFee`: Restaurant-level or item-level packaging fee (default estimate if omitted by search API: `min(25, max(8, round(itemSubtotal * 0.06)))`)
- `deliveryFeeBase`: Distance-based fee table (when live cart not yet probed):
  - `<= 2.0 km`: ₹22
  - `2.01–3.5 km`: ₹29
  - `3.51–5.0 km`: ₹39
  - `> 5.0 km`: ₹49
- `ecoSaverDiscount`: ₹10 off delivery fee when `ecoSaverEnabled === true` and `swiggyOneActive === false` (capped at `deliveryFeeBase`)
- `swiggyOneWaiver`: Full `deliveryFeeBase` waived (`netDeliveryFee = 0`) when `swiggyOneActive === true` and `itemSubtotal >= 149` (or configured Swiggy One MOV)
- `platformFee`: Configurable constant, default `₹10.00`
- `couponDiscount`: Maximum eligible discount from `CouponOptimizer`
- `studentExtraDiscount`: Any stackable Student Rewards cashback/instant discount (default `0` if Student coupon is mutually exclusive with restaurant coupon; configurable `stackable: boolean` per offer)

### Exact Order of Operations (Round to 2 Decimal Places at Each Tax Line)
1. **Net Delivery Fee:**
   $$\text{netDeliveryFee} = \begin{cases} 0 & \text{if Swiggy One free delivery applies} \\ \max(0, \text{deliveryFeeBase} - \text{ecoSaverDiscount}) & \text{otherwise} \end{cases}$$
2. **Total Food Discount:**
   $$\text{totalFoodDiscount} = \min(\text{itemSubtotal}, \text{couponDiscount} + \text{studentExtraDiscount})$$
3. **Taxable Food & Packaging Base (5% Indian Restaurant GST):**
   $$\text{foodGst} = \text{round}_2\Big((\max(0, \text{itemSubtotal} - \text{totalFoodDiscount}) + \text{packagingFee}) \times 0.05\Big)$$
4. **Platform & Delivery GST (18% Service GST):**
   $$\text{platformGst} = \text{round}_2(\text{platformFee} \times 0.18)$$
   $$\text{deliveryGst} = \text{round}_2(\text{netDeliveryFee} \times 0.18)$$
   $$\text{totalTaxes} = \text{round}_2(\text{foodGst} + \text{platformGst} + \text{deliveryGst})$$
5. **Final All-Inclusive Net Payable:**
   $$\text{netPayable} = \text{round}_2\Big((\text{itemSubtotal} - \text{totalFoodDiscount}) + \text{packagingFee} + \text{netDeliveryFee} + \text{platformFee} + \text{totalTaxes}\Big)$$
6. **Gross Undiscounted Reference Total (for Savings Calculation):**
   $$\text{grossWithoutDiscounts} = \text{round}_2\Big(\text{itemSubtotal} + \text{packagingFee} + \text{deliveryFeeBase} + \text{platformFee} + \text{round}_2((\text{itemSubtotal} + \text{packagingFee}) \times 0.05) + \text{round}_2((\text{deliveryFeeBase} + \text{platformFee}) \times 0.18)\Big)$$
   $$\text{effectiveSavings} = \text{round}_2(\max(0, \text{grossWithoutDiscounts} - \text{netPayable}))$$
   $$\text{savingsPercent} = \text{round}_1\left(\frac{\text{effectiveSavings}}{\max(1, \text{grossWithoutDiscounts})} \times 100\right)$$

*Note:* When Stage 2 Live Cart Verification runs via `get_food_cart`, Swiggy's authoritative `pricing.to_pay` overrides the estimated `netPayable`, and `pricingStatus` transitions from `TRUEPRICE_ESTIMATED` to `LIVE_CART_VERIFIED`.

---

## 2. Auto-Coupon Optimizer Algorithm
Given a candidate cart (`itemSubtotal`), `userContext` (`studentRewardsVerified`, `paymentMode`), and list of restaurant + platform coupons:

1. **Eligibility Filter:** Retain coupon $c$ iff:
   - `c.applicable === true`
   - `itemSubtotal >= c.minOrderValue`
   - If `c.source === "STUDENT_REWARDS"`, require `userContext.studentRewardsVerified === true`
   - If `userContext.paymentMode === "COD"`, exclude coupons where `c.paymentConstraint === "UPI_ONLY"`
2. **Discount Evaluation:**
   - Flat coupon: `discount = min(c.flatAmount, itemSubtotal)`
   - Percentage coupon: `discount = min(round_2(itemSubtotal * c.percent / 100), c.maxDiscountCap, itemSubtotal)`
3. **Selection Objective:** Choose coupon $c^*$ maximizing `discount` (tie-break: prefer `STUDENT_REWARDS`, then lower `minOrderValue`, then alphabetical `code`).
4. **Coupon Gap Nudge (Optional Intelligence):** If a cart is slightly over budget (`netPayable <= budgetCap + 35`) OR just ₹1–₹20 below a significantly better coupon's `minOrderValue`, generate a deterministic `rescueHint` (e.g., `"Enable Swiggy One Free Delivery to drop total to ₹192.40"`).

---

## 3. Quality-First & Budget-Utilization Composite Ranking (0–100 Scale)
Strict Gate: Only carts with `netPayable <= budgetCap` enter the main ranked list.

$$\text{CompositeScore} = 0.50 \cdot \text{QualityScore} + 0.30 \cdot \text{BudgetUtilizationScore} + 0.20 \cdot \text{DiscountEfficiencyScore}$$

### Component A: QualityScore (50% Weight)
Prevents low-volume 5.0★ outliers from beating proven 4.4★ campus favorites using **Bayesian Damping**:
$$R_{\text{bayes}} = \frac{v}{v + m} \cdot R + \frac{m}{v + m} \cdot C$$
where $C = 4.0$ (prior mean rating), $m = 100$ (confidence threshold), $R$ = restaurant rating, $v$ = rating count.

- Normalized Restaurant Quality ($0..100$):
  $$Q_{\text{rest}} = \text{clamp}_{0,100}\left(\frac{R_{\text{bayes}} - 3.0}{2.0} \times 100\right)$$
- Normalized Item Quality ($0..100$): average item rating across items in cart (fallback to $R_{\text{bayes}}$ if item-level rating unavailable):
  $$Q_{\text{item}} = \text{clamp}_{0,100}\left(\frac{R_{\text{itemAvg}} - 3.0}{2.0} \times 100\right)$$
- Delivery ETA Reliability Score ($0..100$):
  $$Q_{\text{eta}} = \text{clamp}_{20,100}\Big(100 - \max(0, \text{etaMins} - 25) \times 1.5\Big)$$
- Combined Quality Score:
  $$\text{QualityScore} = \text{round}_1(0.55 \cdot Q_{\text{rest}} + 0.30 \cdot Q_{\text{item}} + 0.15 \cdot Q_{\text{eta}})$$

### Component B: BudgetUtilizationScore (30% Weight — "Closest Value to Price")
Let $u = \text{netPayable} / \text{budgetCap}$. Rewards fuller, high-value meals near the user's budget ceiling (85%–100%) rather than tiny bare-minimum substitutes at 50% of budget:
$$\text{BudgetUtilizationScore}(u) = \begin{cases} 0 & u > 1.00 \\ 100 - \frac{u - 0.97}{0.03} \times 1.0 & 0.97 < u \le 1.00 \\ 92 + \frac{u - 0.85}{0.12} \times 8.0 & 0.85 \le u \le 0.97 \\ 62 + \frac{u - 0.60}{0.25} \times 30.0 & 0.60 \le u < 0.85 \\ \max\left(15, \frac{u}{0.60} \times 62.0\right) & u < 0.60 \end{cases}$$

### Component C: DiscountEfficiencyScore (20% Weight)
Rewards genuine savings unlocked by coupons + Eco Saver / Swiggy One (reaches 100 at ≥35% effective savings):
$$\text{DiscountEfficiencyScore} = \text{round}_1\left(\min\left(100, \frac{\text{effectiveSavings} / \max(1, \text{grossWithoutDiscounts})}{0.35} \times 100\right)\right)$$

### Multi-Leg Aggregation Rules (`legs: CartLeg[]` for 2–3 Store Split Carts)
- **Strict Per-Leg Billing & Safety:** `BillCalculator`, `CouponOptimizer`, coupon `minOrderValue`, `swiggyOneFreeDelivery` MOV (`>= ₹149`), configurable `platformFee`, and the ₹1,000 Builders Club safety cap are evaluated **independently per `CartLeg`** (never on the cross-store sum). Same-store items are always merged into one leg.
- **Combined Payable & Savings:** Sum each line item (`itemSubtotal`, `packagingFee`, `netDeliveryFee`, `platformFee`, `totalTaxes`, `couponDiscount`, `netPayable`) across legs.
- **Parallel Delivery ETA:** `combinedEtaMins = Math.max(...legs.map(l => l.etaMins))`.
- **Weighted Rating:** `combinedRating` is the item-subtotal-weighted average of per-leg Bayesian ratings (`sum(leg.bill.itemSubtotal * leg.bayesianRating) / sum(leg.bill.itemSubtotal)`).
- **Split Convenience Adjustment:** For `legs.length > 1`, apply a `-4.0` point convenience adjustment to `compositeScore` inside Smart Quality Rank **only** (never alter `netPayable`).
- **Default Display Order (`CHEAP_TO_MAX`):** Valid options (`netPayable <= budgetCap`) are ordered from lowest `netPayable` to max within budget (`Lowest Cost`, `Mid-Range`, `Near Budget Max`), while `bestSmartPickCartId` highlights the highest `compositeScore` pick.

---

## 4. Multi-Channel Dineout Comparison Eligibility Rules
Surface a side-by-side **Swiggy Dineout Walk-In Card** ONLY when ALL practical checks pass AND at least one value trigger fires:

### Practical Walk-In Gate (All Must Be True)
1. `userContext.fulfillmentPreference !== "DELIVERY"`
2. `userContext.weatherCondition === "CLEAR"` (suppress walk-in card during `RAINY` or `LATE_NIGHT` with explanatory note `dineoutSkippedReason`)
3. `venue.distanceKm <= 1.5` (walkable ~18 mins) OR (`venue.distanceKm <= 3.0` if campus transit accessible)
4. `venue.estimatedNetPayable <= budgetCap`
5. Venue is currently open or has a free bookable slot within 45 minutes.

### Dineout Bill Estimate Formula
$$\text{dineoutNet} = \text{round}_2\Big((\text{baseTotal} - \text{dineoutDiscount}) \times 1.05\Big)$$
*(Zero delivery fee, zero packaging fee, zero platform fee!)*

### Value Trigger (At Least One Must Be True)
- **LOWER_PRICE:** `dineoutNet <= bestDelivery.bill.netPayable - 15` (at least ₹15 cheaper all-in)
- **HIGHER_QUALITY:** `venue.rating >= bestDelivery.restaurantRating + 0.1` AND `dineoutNet <= budgetCap`
- **BOTH:** Both conditions satisfied (highest priority badge: `"Walk 8 min • Better Rated & ₹15 Cheaper"`).

### Live Swiggy Offer-Based Fallback (`comparisonMode: "LIVE_OFFER_ESTIMATE"`)
Swiggy's live `search_restaurants_dineout` endpoint does not return `menuItems[]` or `slots[]`. When `venue.menuItems.length === 0`, TruePrice **never invents dish prices or a default 20% discount**:
- Only surfaces the venue if `distanceKm <= 1.5` AND (a real offer/deal title or explicit `%` off is returned OR `venue.rating >= bestDelivery.restaurantRating + 0.1`).
- Sets `estimatedBaseTotal`, `estimatedDiscount`, `estimatedGst`, `estimatedNetPayable`, and `savingsVsBestDelivery` to `0`, and displays `costForTwo`, real offer title, rating, distance, and live slot lookup (`get_available_slots` with IST `date`).

---

## 5. Verified Reference Benchmark (`"veg pizza and fries under ₹200"`)
Use these **exact programmatically verified figures** as Unit Test Assertions in `packages/shared`:

*Context:* `budgetCap = ₹200`, `ecoSaverEnabled = true`, `swiggyOneActive = false`, `studentRewardsVerified = true`, `paymentMode = "UPI"`, `platformFee = ₹10`.

| Candidate | Base Items | Coupon / Eco Saver | Taxes (GST) | Net Payable | Gross / Savings | Quality | Budget Util | Discount Eff | **Composite** | Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **#1 OvenStory Campus Express** (4.4★, 1,420, 28m) | ₹208 + ₹15 pkg + ₹29 del | `CAMPUS70` (-₹70), Eco (-₹10) | ₹12.87 (₹7.65+₹1.80+₹3.42) | **₹194.87** | ₹280.17 / **₹85.30** | 71.6 | 99.9 | 87.0 | **83.2** | **RANK #1** |
| **#2 La Pino'z Student Hub** (4.2★, 890, 31m) | ₹189 + ₹12 pkg + ₹24 del | `TRYNEW` (-₹40), Eco (-₹10) | ₹12.37 (₹8.05+₹1.80+₹2.52) | **₹197.37** | ₹251.17 / **₹53.80** | 62.6 | 99.4 | 61.2 | **73.4** | **RANK #2** |
| **#3 Budget Bite Cafe** (3.5★, 64, 38m) | ₹124 + ₹8 pkg + ₹22 del | `SAVE15` (-₹15), Eco (-₹10) | ₹9.81 (₹5.85+₹1.80+₹2.16) | **₹148.81** | ₹176.36 / **₹27.55** | 40.2 | 79.3 | 44.6 | **52.8** | **RANK #3** |
| **Near-Miss: Domino's Pizza** (4.5★, 3,200, 24m) | ₹238 + ₹14 pkg + ₹29 del | `DOM80` (-₹80), Eco (-₹10) | ₹13.82 | **₹214.82** | ₹310.62 / ₹95.80 | — | 0.0 | — | — | **Filtered Out** (Rescued at **₹192.40** with Swiggy One!) |
| **Dineout: The Crust Patio** (4.5★, 1,180, 0.6 km) | ₹228 (₹149+₹79), ₹0 fees | Dineout Student 25% (-₹57) | ₹8.55 (5% GST) | **₹179.55** | ₹239.40 / **₹59.85** | — | — | — | — | **Dineout Card** (`BOTH`: -₹15.32 & +0.1★) |
