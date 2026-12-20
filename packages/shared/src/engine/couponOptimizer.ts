import type { AppliedCouponInfo, CouponDefinition, PaymentMode } from "../types.js";
import { round2 } from "./billCalculator.js";

export interface CouponOptimizationResult {
  bestCoupon: AppliedCouponInfo | null;
  eligibleCount: number;
  evaluatedCount: number;
  nearThresholdHint?: string;
}

const SOURCE_PRIORITY: Record<CouponDefinition["source"], number> = {
  STUDENT_REWARDS: 0,
  PAYMENT_PROMO: 1,
  RESTAURANT: 2
};

export function computeCouponDiscount(coupon: CouponDefinition, itemSubtotal: number): number {
  if (itemSubtotal <= 0) return 0;
  if (coupon.type === "FLAT") {
    return round2(Math.min(coupon.flatAmount ?? 0, itemSubtotal));
  }
  const rawPercent = round2((itemSubtotal * (coupon.percent ?? 0)) / 100);
  const capped = coupon.maxDiscountCap !== undefined ? Math.min(rawPercent, coupon.maxDiscountCap) : rawPercent;
  return round2(Math.min(capped, itemSubtotal));
}

export function optimizeCoupons(params: {
  itemSubtotal: number;
  coupons: CouponDefinition[];
  studentRewardsVerified: boolean;
  paymentMode: PaymentMode;
}): CouponOptimizationResult {
  const { itemSubtotal, coupons, studentRewardsVerified, paymentMode } = params;

  const eligible: Array<{ coupon: CouponDefinition; discountAmount: number }> = [];
  let nearThresholdHint: string | undefined;

  for (const coupon of coupons) {
    if (!coupon.applicable) continue;
    if (coupon.source === "STUDENT_REWARDS" && !studentRewardsVerified) continue;
    if (paymentMode === "COD" && coupon.paymentConstraint === "UPI_ONLY") continue;

    if (itemSubtotal < coupon.minOrderValue) {
      const gap = round2(coupon.minOrderValue - itemSubtotal);
      if (gap > 0 && gap <= 25 && !nearThresholdHint) {
        const potentialDiscount = computeCouponDiscount(coupon, coupon.minOrderValue);
        nearThresholdHint = `Add ₹${gap.toFixed(0)} more to unlock ${coupon.code} (-₹${potentialDiscount.toFixed(0)})`;
      }
      continue;
    }

    const discountAmount = computeCouponDiscount(coupon, itemSubtotal);
    if (discountAmount > 0) {
      eligible.push({ coupon, discountAmount });
    }
  }

  eligible.sort((a, b) => {
    if (b.discountAmount !== a.discountAmount) {
      return b.discountAmount - a.discountAmount;
    }
    const prioDiff = SOURCE_PRIORITY[a.coupon.source] - SOURCE_PRIORITY[b.coupon.source];
    if (prioDiff !== 0) return prioDiff;
    if (a.coupon.minOrderValue !== b.coupon.minOrderValue) {
      return a.coupon.minOrderValue - b.coupon.minOrderValue;
    }
    return a.coupon.code.localeCompare(b.coupon.code);
  });

  const winner = eligible[0];
  return {
    bestCoupon: winner
      ? {
          code: winner.coupon.code,
          title: winner.coupon.title,
          discountAmount: winner.discountAmount,
          minOrderValue: winner.coupon.minOrderValue,
          source: winner.coupon.source,
          paymentConstraint: winner.coupon.paymentConstraint
        }
      : null,
    eligibleCount: eligible.length,
    evaluatedCount: coupons.length,
    nearThresholdHint
  };
}
