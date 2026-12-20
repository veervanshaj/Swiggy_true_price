import type { BillBreakdown, CartLeg, CartLineItem, ScoreBreakdown } from "../types.js";
import { round1, round2 } from "./billCalculator.js";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeBayesianRating(rating: number, ratingCount: number): number {
  const C = 4.0;
  const m = 100;
  const v = Math.max(0, ratingCount);
  return round2((v / (v + m)) * rating + (m / (v + m)) * C);
}

export function computeBayesianRatingExact(rating: number, ratingCount: number): number {
  const C = 4.0;
  const m = 100;
  const v = Math.max(0, ratingCount);
  return (v / (v + m)) * rating + (m / (v + m)) * C;
}

export function computeBudgetUtilizationScore(netPayable: number, budgetCap: number): number {
  if (budgetCap <= 0 || netPayable > budgetCap) return 0;
  const u = netPayable / budgetCap;
  let raw: number;
  if (u > 0.97) {
    raw = 100 - ((u - 0.97) / 0.03) * 1.0;
  } else if (u >= 0.85) {
    raw = 92 + ((u - 0.85) / 0.12) * 8.0;
  } else if (u >= 0.6) {
    raw = 62 + ((u - 0.6) / 0.25) * 30.0;
  } else {
    raw = Math.max(15, (u / 0.6) * 62.0);
  }
  return round1(raw);
}

export function scoreCandidateCart(params: {
  restaurantRating: number;
  ratingCount: number;
  etaMins: number;
  items: CartLineItem[];
  bill: BillBreakdown;
  budgetCap: number;
  appliedCouponCode?: string | null;
}): ScoreBreakdown {
  const { restaurantRating, ratingCount, etaMins, items, bill, budgetCap, appliedCouponCode } = params;

  const rBayesExact = computeBayesianRatingExact(restaurantRating, ratingCount);
  const bayesianRating = round2(rBayesExact);

  const qRest = clamp(((rBayesExact - 3.0) / 2.0) * 100, 0, 100);

  const ratedItems = items.filter((item) => typeof item.itemRating === "number");
  const rItemAvg =
    ratedItems.length > 0
      ? ratedItems.reduce((acc, item) => acc + (item.itemRating ?? rBayesExact), 0) / ratedItems.length
      : rBayesExact;
  const qItem = clamp(((rItemAvg - 3.0) / 2.0) * 100, 0, 100);

  const qEta = clamp(100 - Math.max(0, etaMins - 25) * 1.5, 20, 100);

  const qualityScore = round1(0.55 * qRest + 0.3 * qItem + 0.15 * qEta);
  const budgetUtilizationScore = computeBudgetUtilizationScore(bill.netPayable, budgetCap);

  const savingsRatio = bill.effectiveSavings / Math.max(1, bill.grossWithoutDiscounts);
  const discountEfficiencyScore = round1(Math.min(100, (savingsRatio / 0.35) * 100));

  const compositeScore = round1(
    0.5 * qualityScore + 0.3 * budgetUtilizationScore + 0.2 * discountEfficiencyScore
  );

  const explanationTags: string[] = [];
  if (restaurantRating >= 4.2) {
    explanationTags.push(`Top Rated ${restaurantRating.toFixed(1)}★`);
  } else {
    explanationTags.push(`${restaurantRating.toFixed(1)}★ Rated`);
  }
  const utilPct = Math.round((bill.netPayable / Math.max(1, budgetCap)) * 100);
  if (bill.netPayable <= budgetCap) {
    explanationTags.push(`${utilPct}% Budget Fit`);
  }
  if (bill.effectiveSavings >= 10) {
    explanationTags.push(`Saves ₹${Math.round(bill.effectiveSavings)}`);
  }
  if (appliedCouponCode) {
    explanationTags.push(`${appliedCouponCode} Applied`);
  }

  return {
    bayesianRating,
    qualityScore,
    budgetUtilizationScore,
    discountEfficiencyScore,
    compositeScore,
    explanationTags
  };
}

export function scoreMultiLegCart(params: {
  legs: CartLeg[];
  bill: BillBreakdown;
  budgetCap: number;
}): ScoreBreakdown {
  const { legs, bill, budgetCap } = params;
  if (legs.length === 1) {
    const leg = legs[0];
    return scoreCandidateCart({
      restaurantRating: leg.restaurantRating,
      ratingCount: leg.ratingCount,
      etaMins: leg.etaMins,
      items: leg.items,
      bill,
      budgetCap,
      appliedCouponCode: leg.appliedCoupon?.code
    });
  }

  const totalSub = Math.max(
    1,
    legs.reduce((sum, leg) => sum + leg.bill.itemSubtotal, 0)
  );
  const weightedBayes =
    legs.reduce((sum, leg) => sum + leg.bill.itemSubtotal * leg.bayesianRating, 0) / totalSub;
  const weightedRawRating =
    legs.reduce((sum, leg) => sum + leg.bill.itemSubtotal * leg.restaurantRating, 0) / totalSub;

  const bayesianRating = round2(weightedBayes);
  const combinedEtaMins = Math.max(...legs.map((l) => l.etaMins));
  const allItems = legs.flatMap((l) => l.items);

  const qRest = clamp(((weightedBayes - 3.0) / 2.0) * 100, 0, 100);
  const ratedItems = allItems.filter((item) => typeof item.itemRating === "number");
  const rItemAvg =
    ratedItems.length > 0
      ? ratedItems.reduce((acc, item) => acc + (item.itemRating ?? weightedBayes), 0) / ratedItems.length
      : weightedBayes;
  const qItem = clamp(((rItemAvg - 3.0) / 2.0) * 100, 0, 100);
  const qEta = clamp(100 - Math.max(0, combinedEtaMins - 25) * 1.5, 20, 100);

  const qualityScore = round1(0.55 * qRest + 0.3 * qItem + 0.15 * qEta);
  const budgetUtilizationScore = computeBudgetUtilizationScore(bill.netPayable, budgetCap);

  const savingsRatio = bill.effectiveSavings / Math.max(1, bill.grossWithoutDiscounts);
  const discountEfficiencyScore = round1(Math.min(100, (savingsRatio / 0.35) * 100));

  const rawComposite =
    0.5 * qualityScore + 0.3 * budgetUtilizationScore + 0.2 * discountEfficiencyScore;
  // -4 convenience penalty for 2+ store split inside Smart Quality Rank only (never alters netPayable)
  const compositeScore = round1(Math.max(0, rawComposite - 4.0));

  const explanationTags: string[] = [
    `${legs.length}-Store Split`,
    `${weightedRawRating.toFixed(1)}★ Weighted`
  ];
  const utilPct = Math.round((bill.netPayable / Math.max(1, budgetCap)) * 100);
  if (bill.netPayable <= budgetCap) {
    explanationTags.push(`${utilPct}% Budget Fit`);
  }
  if (bill.effectiveSavings >= 10) {
    explanationTags.push(`Saves ₹${Math.round(bill.effectiveSavings)}`);
  }

  return {
    bayesianRating,
    qualityScore,
    budgetUtilizationScore,
    discountEfficiencyScore,
    compositeScore,
    explanationTags
  };
}
