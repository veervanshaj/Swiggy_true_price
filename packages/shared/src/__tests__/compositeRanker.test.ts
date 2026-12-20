import { describe, expect, it } from "vitest";
import { calculateDeliveryBill } from "../engine/billCalculator.js";
import { scoreCandidateCart } from "../engine/compositeRanker.js";
import type { CartLineItem } from "../types.js";

function makeDummyItems(ratings: number[]): CartLineItem[] {
  return ratings.map((r, idx) => ({
    menuItemId: `m_${idx}`,
    name: `Item ${idx}`,
    quantity: 1,
    unitPrice: 100,
    isVeg: true,
    itemRating: r,
    matchedIntentIds: [`intent_${idx}`],
    isComboSku: false
  }));
}

describe("CompositeRanker", () => {
  it("ranks OvenStory (83.2) > La Pino'z (73.4) > Budget Bite (52.8) on ₹200 cap", () => {
    const osBill = calculateDeliveryBill({
      itemSubtotal: 208,
      packagingFee: 15,
      deliveryFeeBase: 29,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      platformFee: 10,
      couponDiscount: 70
    });
    const osScore = scoreCandidateCart({
      restaurantRating: 4.4,
      ratingCount: 1420,
      etaMins: 28,
      items: makeDummyItems([4.3, 4.3]),
      bill: osBill,
      budgetCap: 200,
      appliedCouponCode: "CAMPUS70"
    });

    const lpBill = calculateDeliveryBill({
      itemSubtotal: 189,
      packagingFee: 12,
      deliveryFeeBase: 24,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      platformFee: 10,
      couponDiscount: 40
    });
    const lpScore = scoreCandidateCart({
      restaurantRating: 4.2,
      ratingCount: 890,
      etaMins: 31,
      items: makeDummyItems([4.1]),
      bill: lpBill,
      budgetCap: 200,
      appliedCouponCode: "TRYNEW"
    });

    const bbBill = calculateDeliveryBill({
      itemSubtotal: 124,
      packagingFee: 8,
      deliveryFeeBase: 22,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      platformFee: 10,
      couponDiscount: 15
    });
    const bbScore = scoreCandidateCart({
      restaurantRating: 3.5,
      ratingCount: 64,
      etaMins: 38,
      items: makeDummyItems([3.4, 3.4]),
      bill: bbBill,
      budgetCap: 200,
      appliedCouponCode: "SAVE15"
    });

    expect(osScore.qualityScore).toBeCloseTo(71.6, 1);
    expect(osScore.budgetUtilizationScore).toBeCloseTo(99.9, 1);
    expect(osScore.discountEfficiencyScore).toBeCloseTo(87.0, 1);
    expect(osScore.compositeScore).toBeCloseTo(83.2, 1);

    expect(lpScore.qualityScore).toBeCloseTo(62.6, 1);
    expect(lpScore.budgetUtilizationScore).toBeCloseTo(99.4, 1);
    expect(lpScore.discountEfficiencyScore).toBeCloseTo(61.2, 1);
    expect(lpScore.compositeScore).toBeCloseTo(73.4, 1);

    expect(bbScore.qualityScore).toBeCloseTo(40.2, 1);
    expect(bbScore.budgetUtilizationScore).toBeCloseTo(79.3, 1);
    expect(bbScore.discountEfficiencyScore).toBeCloseTo(44.6, 1);
    expect(bbScore.compositeScore).toBeCloseTo(52.8, 1);

    expect(osScore.compositeScore).toBeGreaterThan(lpScore.compositeScore);
    expect(lpScore.compositeScore).toBeGreaterThan(bbScore.compositeScore);
  });

  it("applies Bayesian damping so a 5.0★ store with 4 ratings does not beat a 4.4★ store with 1,420 ratings", () => {
    const bill = calculateDeliveryBill({
      itemSubtotal: 200,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      couponDiscount: 40
    });

    const outlier = scoreCandidateCart({
      restaurantRating: 5.0,
      ratingCount: 4,
      etaMins: 25,
      items: makeDummyItems([5.0]),
      bill,
      budgetCap: 200
    });

    const proven = scoreCandidateCart({
      restaurantRating: 4.4,
      ratingCount: 1420,
      etaMins: 25,
      items: makeDummyItems([4.4]),
      bill,
      budgetCap: 200
    });

    expect(proven.bayesianRating).toBeGreaterThan(outlier.bayesianRating);
  });

  it("gives 0 budgetUtilizationScore for carts over budgetCap", () => {
    const overBill = calculateDeliveryBill({
      itemSubtotal: 238,
      packagingFee: 14,
      deliveryFeeBase: 29,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      couponDiscount: 80
    });
    expect(overBill.netPayable).toBe(214.82);

    const score = scoreCandidateCart({
      restaurantRating: 4.5,
      ratingCount: 3200,
      etaMins: 24,
      items: makeDummyItems([4.5]),
      bill: overBill,
      budgetCap: 200
    });
    expect(score.budgetUtilizationScore).toBe(0);
  });
});
