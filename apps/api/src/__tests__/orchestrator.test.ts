import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../index.js";

const BASE_CONTEXT = {
  campusId: "chitkara-pb",
  label: "Chitkara University Gate 1, Rajpura",
  addressId: "addr_campus_gate_1",
  latitude: 30.5161,
  longitude: 76.6598,
  studentRewardsVerified: true,
  swiggyOneActive: false,
  ecoSaverEnabled: true,
  paymentMode: "UPI",
  weatherCondition: "CLEAR",
  mode: "SANDBOX",
  autoVerifyTopN: 0
};

describe("TruePrice Orchestrator & API Integration (Multi-Cart + Cheap-to-Max)", () => {
  const app = createApp();

  it("Scenario 1: veg pizza and fries under ₹200 returns Cheap -> Max ladder + Best Smart Pick OvenStory + near-miss + Dineout", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "veg pizza and fries under ₹200", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThanOrEqual(3);

    // Default sort is CHEAP_TO_MAX (ascending netPayable)
    for (let i = 1; i < res.body.results.length; i++) {
      expect(res.body.results[i].bill.netPayable).toBeGreaterThanOrEqual(
        res.body.results[i - 1].bill.netPayable
      );
    }

    // Verify exact benchmark items & bestSmartPickCartId
    const budgetBite = res.body.results.find(
      (r: { restaurantName: string }) => r.restaurantName === "Budget Bite Cafe"
    );
    const ovenStory = res.body.results.find(
      (r: { restaurantName: string }) => r.restaurantName === "OvenStory Campus Express"
    );
    const laPinoz = res.body.results.find(
      (r: { restaurantName: string }) => r.restaurantName === "La Pino'z Student Hub"
    );

    expect(budgetBite.bill.netPayable).toBe(148.81);
    expect(ovenStory.bill.netPayable).toBe(194.87);
    expect(ovenStory.score.compositeScore).toBeCloseTo(83.2, 1);
    expect(laPinoz.bill.netPayable).toBe(197.37);
    expect(res.body.meta.bestSmartPickCartId).toBe(ovenStory.cartCandidateId);

    const dominos = res.body.nearMisses.find(
      (n: { restaurantName: string }) => n.restaurantName === "Domino's Pizza"
    );
    expect(dominos).toBeDefined();
    expect(dominos.bill.netPayable).toBe(214.82);
    expect(dominos.swOneRescuedTotal).toBe(192.4);

    expect(res.body.dineoutComparison).not.toBeNull();
    expect(res.body.dineoutComparison.restaurantName).toBe("The Crust Patio");
    expect(res.body.dineoutComparison.estimatedNetPayable).toBe(179.55);
  });

  it("Scenario 1b: toggling Weather to RAINY suppresses Dineout cleanly", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({
        query: "veg pizza and fries under ₹200",
        context: { ...BASE_CONTEXT, weatherCondition: "RAINY" }
      });

    expect(res.status).toBe(200);
    expect(res.body.dineoutComparison).toBeNull();
    expect(res.body.dineoutSkippedReason).toContain("rain");
  });

  it("Scenario 2: chicken biryani and coke under ₹220 pairs non-veg main + veg Coke + Dineout Nizam's Courtyard", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "chicken biryani and coke under ₹220", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThanOrEqual(2);
    const behrouz = res.body.results.find(
      (r: { restaurantName: string }) => r.restaurantName === "Behrouz Student Bowls"
    );
    expect(behrouz).toBeDefined();
    expect(behrouz.bill.netPayable).toBeLessThanOrEqual(220);
    expect(res.body.dineoutComparison?.restaurantName).toBe("Nizam's Courtyard");
  });

  it("Scenario 3: paneer roll and cold coffee under ₹160 finds Faasos Campus Wraps", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "paneer roll and cold coffee under ₹160", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThanOrEqual(1);
    const faasos = res.body.results.find(
      (r: { restaurantName: string }) => r.restaurantName === "Faasos Campus Wraps"
    );
    expect(faasos).toBeDefined();
    expect(faasos.bill.netPayable).toBeLessThanOrEqual(160);
  });

  it("Scenario 4: 2 veg burgers and fries under ₹250 multiplies burger quantity=2", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "2 veg burgers and fries under ₹250", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThanOrEqual(1);
    const burgerSingh = res.body.results.find(
      (r: { restaurantName: string }) => r.restaurantName === "Burger Singh Campus"
    );
    expect(burgerSingh).toBeDefined();
    expect(burgerSingh.bill.itemSubtotal).toBe(253);
    expect(burgerSingh.bill.netPayable).toBeLessThanOrEqual(250);
  });

  it("Scenario 5: sushi and matcha under ₹150 returns honest zero-match with unmatchedIntentLabels (no misleading budget bump)", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "sushi and matcha under ₹150", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
    expect(res.body.meta.totalCartPairsEvaluated).toBe(0);
    expect(res.body.meta.unmatchedIntentLabels).toEqual(["sushi", "matcha"]);
    expect(res.body.meta.suggestedBudgetBumpInr).toBeUndefined();
  });

  it("Scenario 5b: veg pizza and fries under ₹110 (all pairs over budget) sets suggestedBudgetBumpInr", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "veg pizza and fries under ₹110", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
    expect(res.body.meta.rejectedOverBudgetCount).toBeGreaterThan(0);
    expect(res.body.meta.suggestedBudgetBumpInr).toBeGreaterThan(110);
  });

  it("Scenario 6: roll and pizza under ₹250 produces mixed 1-store and 2-store split options across Cheap -> Max tiers", async () => {
    const res = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "roll and pizza under ₹250", context: BASE_CONTEXT });

    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThanOrEqual(4);
    expect(res.body.meta.singleStoreCount).toBeGreaterThanOrEqual(2);
    expect(res.body.meta.multiStoreCount).toBeGreaterThanOrEqual(2);

    // Strictly ordered CHEAP_TO_MAX
    for (let i = 1; i < res.body.results.length; i++) {
      expect(res.body.results[i].bill.netPayable).toBeGreaterThanOrEqual(
        res.body.results[i - 1].bill.netPayable
      );
      expect(res.body.results[i].bill.netPayable).toBeLessThanOrEqual(250);
    }

    // Verify 2-store split legs have independent billing, distinct stores, and parallel ETA
    const splitOpt = res.body.results.find((r: { isSplitCart: boolean }) => r.isSplitCart);
    expect(splitOpt).toBeDefined();
    expect(splitOpt.legs).toHaveLength(2);
    expect(splitOpt.legs[0].restaurantId).not.toBe(splitOpt.legs[1].restaurantId);
    expect(splitOpt.etaMins).toBe(
      Math.max(splitOpt.legs[0].etaMins, splitOpt.legs[1].etaMins)
    );
    expect(splitOpt.bill.platformFee).toBe(20); // ₹10 per leg
  });

  it("One-Tap Sequential Multi-Leg Cart Load + Order Confirmation Gate + ₹1,000 Safety Cap", async () => {
    const searchRes = await request(app)
      .post("/api/trueprice/search")
      .send({ query: "roll and pizza under ₹250", context: BASE_CONTEXT });
    const splitCard = searchRes.body.results.find((r: { isSplitCart: boolean }) => r.isSplitCart);
    expect(splitCard).toBeDefined();

    // Load Leg 1 then Leg 2 sequentially
    for (const leg of splitCard.legs) {
      const loadRes = await request(app)
        .post("/api/trueprice/cart/load")
        .send({
          cartCandidateId: `${splitCard.cartCandidateId}_leg_${leg.legIndex}`,
          restaurantId: leg.restaurantId,
          restaurantName: leg.restaurantName,
          items: leg.items,
          couponCode: leg.appliedCoupon?.code ?? null,
          estimatedNetPayable: leg.bill.netPayable,
          distanceKm: leg.distanceKm,
          packagingFee: leg.bill.packagingFee,
          deliveryFeeBase: leg.bill.deliveryFeeBase,
          context: BASE_CONTEXT
        });
      expect(loadRes.status).toBe(200);
      expect(loadRes.body.pricingStatus).toBe("LIVE_CART_VERIFIED");
      expect(loadRes.body.bill.netPayable).toBe(leg.bill.netPayable);
    }

    // Missing userConfirmed -> 400
    const unconfirmed = await request(app)
      .post("/api/trueprice/order/confirm")
      .send({
        addressId: "addr_campus_gate_1",
        paymentMethod: "UPI",
        expectedTotal: splitCard.legs[0].bill.netPayable,
        userConfirmed: false,
        context: BASE_CONTEXT
      });
    expect(unconfirmed.status).toBe(400);

    // Over ₹1,000 cap -> 400
    const overCap = await request(app)
      .post("/api/trueprice/order/confirm")
      .send({
        addressId: "addr_campus_gate_1",
        paymentMethod: "UPI",
        expectedTotal: 1050,
        userConfirmed: true,
        context: BASE_CONTEXT
      });
    expect(overCap.status).toBe(400);

    // Valid confirmed order for Leg 1 -> 200
    const confirmed = await request(app)
      .post("/api/trueprice/order/confirm")
      .send({
        addressId: "addr_campus_gate_1",
        paymentMethod: "UPI",
        expectedTotal: splitCard.legs[0].bill.netPayable,
        userConfirmed: true,
        context: BASE_CONTEXT
      });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.orderId).toMatch(/^SBX_ORD_/);
  });
});
