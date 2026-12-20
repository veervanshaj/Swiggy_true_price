import { describe, expect, it } from "vitest";
import { optimizeCoupons } from "../engine/couponOptimizer.js";
import type { CouponDefinition } from "../types.js";

const SAMPLE_COUPONS: CouponDefinition[] = [
  {
    code: "UPI80",
    title: "₹80 off on UPI",
    type: "FLAT",
    flatAmount: 80,
    minOrderValue: 200,
    applicable: true,
    source: "PAYMENT_PROMO",
    paymentConstraint: "UPI_ONLY"
  },
  {
    code: "STUD60",
    title: "₹60 off Student Rewards",
    type: "FLAT",
    flatAmount: 60,
    minOrderValue: 180,
    applicable: true,
    source: "STUDENT_REWARDS",
    paymentConstraint: "ANY"
  },
  {
    code: "PCT25",
    title: "25% off up to ₹70",
    type: "PERCENT",
    percent: 25,
    maxDiscountCap: 70,
    minOrderValue: 150,
    applicable: true,
    source: "RESTAURANT",
    paymentConstraint: "ANY"
  }
];

describe("CouponOptimizer", () => {
  it("filters out UPI_ONLY coupons when user paymentMode is COD", () => {
    const res = optimizeCoupons({
      itemSubtotal: 220,
      coupons: SAMPLE_COUPONS,
      studentRewardsVerified: true,
      paymentMode: "COD"
    });
    expect(res.bestCoupon?.code).toBe("STUD60");
  });

  it("filters out STUDENT_REWARDS coupons when studentRewardsVerified is false", () => {
    const res = optimizeCoupons({
      itemSubtotal: 220,
      coupons: SAMPLE_COUPONS,
      studentRewardsVerified: false,
      paymentMode: "COD"
    });
    // 25% of 220 = 55
    expect(res.bestCoupon?.code).toBe("PCT25");
    expect(res.bestCoupon?.discountAmount).toBe(55);
  });

  it("selects percentage coupon with maxCap vs flat coupon whichever yields higher rupee savings", () => {
    const res = optimizeCoupons({
      itemSubtotal: 280,
      coupons: SAMPLE_COUPONS,
      studentRewardsVerified: true,
      paymentMode: "COD"
    });
    // 25% of 280 = 70 vs flat 60
    expect(res.bestCoupon?.code).toBe("PCT25");
    expect(res.bestCoupon?.discountAmount).toBe(70);
  });
});
