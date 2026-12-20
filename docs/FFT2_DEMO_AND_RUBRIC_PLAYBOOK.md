# FFT2_DEMO_AND_RUBRIC_PLAYBOOK.md — Swiggy Food for Thought 2.0 Playbook

## 1. Alignment with Official Evaluation Rubric
Swiggy Food for Thought 2.0 evaluates submissions on **70% Business Case (5 Slides)** + **30% Prototype Demonstration (Web App Video Walkthrough)**.

| Prototype Criterion | How Swiggy TruePrice Scores Maximum Marks |
| :--- | :--- |
| **Problem-Solution Fit** | Directly eliminates the two top student ordering drop-offs validated by primary campus research: (1) Checkout Price Escalation (₹139 menu item exploding to ₹230+ after fees/GST) and (2) Manual multi-item + coupon trial-and-error across tabs. |
| **Core User Journey** | Zero-friction flow: 1 natural-language prompt → Parsed editable intent pills → Verified all-inclusive ranked carts → Side-by-side Dineout walk-in alternative → One-tap pre-built cart with auto-applied coupon & 5-min price-lock. |
| **Swiggy MCP Usage** | Integrates **both** Swiggy Food MCP (`mcp.swiggy.com/food`) and Swiggy Dineout MCP (`mcp.swiggy.com/dineout`) via Streamable HTTP + OAuth 2.1 PKCE — plus a real local stateless Streamable HTTP MCP server (`:3002`) — engineering around real Swiggy constraints (single-restaurant cart mutex, `vegFilter` post-filter, `variants` vs `variantsV2`, `agentgateway` HTTP `429` throttling with RAM caching & `autoVerifyTopN = 0` default, live `get_payment_options`, ₹1,000 per-leg cap, and `get_food_orders` check-before-retry recovery). Live MCP Inspector Drawer proves every JSON-RPC tool call visually. |
| **Feasibility** | Built with a lightweight Two-Stage Pricing Architecture (parallel read-only menu discovery + serialized Top-K live cart verification) that works today on Swiggy's public MCP stack without requiring new merchant onboarding or cash-burn subsidies. |

---

## 2. 2.5-Minute Prototype Video Walkthrough Script (Shot-by-Shot)

### [0:00 – 0:20] The Hook — Checkout Price Shock
- *Screen:* Open Swiggy TruePrice in clean consumer mode (Inspector closed).
- *Narration:* "Students don't search by base menu price — they have a hard ₹200 ceiling in their UPI wallet. Today, building a ₹200 pizza-and-fries cart takes 6 minutes of manual coupon trial-and-error. Meet **Swiggy TruePrice**, powered by Swiggy Food and Dineout MCP."

### [0:20 – 0:55] Multi-Item Prompt + Cheap → Max Ladder & Best Pick
- *Action:* Click chip `🍕 Veg pizza & fries under ₹200`. Show live SSE stepper completing in <2s.
- *Highlight:* Show the default **Cheap → Max** ladder (`Budget Bite ₹148.81` → `OvenStory ₹194.87` → `La Pino'z ₹197.37`) paired with the pinned **`TruePrice Best Pick`** callout (**OvenStory Campus Express — ₹194.87 All-In, 4.4★, Score 83.2**). Expand the **Exact Bill Breakdown** showing how a ₹280.17 gross cart drops to ₹194.87 using `CAMPUS70` + Eco Saver.
- *Killer Moment:* Click `Smart Quality Rank` to show Quality + Budget Utilization moving OvenStory to the top, then click **`Roll & pizza under ₹250`** and filter **`2+ Stores`** to showcase 2-store split carts (`CartLeg[]`) with independent per-leg billing and parallel ETA.

### [0:55 – 1:25] Swiggy One Near-Miss Rescue & Multi-Channel Dineout
- *Action:* Return to `Veg pizza & fries under ₹200` and expand **Near-Miss Rescue** showing Domino's (4.5★) at ₹214.82. Toggle **Swiggy One ON** in top bar → Domino's immediately unlocks at **₹192.40** (zero-CAC organic Swiggy One conversion lever!).
- *Action:* Scroll to the **Swiggy Dineout Walk-In Card** (**The Crust Patio — 600m walk, 4.5★, ₹179.55 All-In**). Briefly flip Weather to `Rainy` in Inspector demo controls to prove context-awareness (card intelligently hides during rain), then flip back to `Clear`. Note that in `Live Swiggy` mode, Dineout honestly displays `LIVE_OFFER_ESTIMATE` (`costForTwo` + real offer title) without inventing dish totals or fake 20% discounts.

### [1:25 – 2:00] One-Tap Pre-Built Cart + Live MCP Inspector Proof
- *Action:* Press `I` to slide open the **Live MCP Inspector Drawer** (highlight `Student Rewards` toggle and `Auto-Verify Top N = 0` rate-limit protection).
- *Action:* Click **`Load Pre-Built Cart • ₹194.87`** on OvenStory (or a **2-Store Split Cart** to show sequential Leg 1 → Leg 2 checkout with `remainingBudget` and `Skip Leg`).
- *Highlight:* Show the Inspector trace lighting up in real time (`search_menu → get_restaurant_menu → search_restaurants_dineout → update_food_cart → fetch_food_coupons → apply_food_coupon → get_food_cart → get_payment_options`), the **5-minute Price-Lock timer**, and the **Explicit Confirmation Gate** + `get_food_orders` check-before-retry recovery respecting Swiggy's non-idempotent checkout safety rule.

### [2:00 – 2:30] Edge Case Proof & Business Impact Bridge
- *Action:* Rapidly click `🍗 Chicken biryani & coke under ₹220` (shows smart non-veg main + veg drink pairing) and `🍣 Sushi & matcha under ₹150` (shows honest zero-result + budget-bump handling, no hallucination).
- *Narration:* "Zero extra subsidy burn. Higher checkout conversion, organic Eco Saver & Swiggy One adoption, and cross-vertical Food-to-Dineout discovery — all built directly on Swiggy MCP."

---

## 3. Judge Q&A Technical Defense Cheat Sheet
- **Q: Swiggy's MCP cart only holds one restaurant at a time — how do you compare 10 restaurants?**
  - *A:* Two-Stage Architecture: Stage 1 runs read-only `search_menu` / `get_restaurant_menu` in parallel and prunes candidates locally using our GST/fee/coupon estimator. Stage 2 uses a per-session FIFO `CartSessionLock` mutex to verify only the selected cart (or Top 2) via `update_food_cart → apply_food_coupon → get_food_cart`.
- **Q: Doesn't showing all-inclusive totals upfront reduce cart clicks?**
  - *A:* The opposite for budget-constrained students — upfront pricing paired with *auto-applied coupons and Eco Saver* eliminates checkout abandonment ("sticker shock drop-off") while surfacing higher-AOV fuller meals right at the student's ₹185–₹199 ceiling instead of ₹99 bare-minimum items.
- **Q: Why surface Dineout inside a delivery search — won't it cannibalize delivery?**
  - *A:* Only when Dineout is within walking distance, weather is clear, and Dineout offers a strictly better price (≥₹15 lower) or higher rating within cap. For low-margin <₹200 deliveries where delivery cost eats Swiggy's contribution margin, shifting price-sensitive students to high-margin Dineout bookings actually *improves* net platform unit economics!
