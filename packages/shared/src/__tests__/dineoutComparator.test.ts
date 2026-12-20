import { describe, expect, it } from "vitest";
import { evaluateDineoutAlternatives } from "../engine/dineoutComparator.js";
import { parseBudgetIntentDeterministically } from "../engine/deterministicIntentParser.js";
import type { DineoutVenueSummary, RankedCartResult, UserContext } from "../types.js";

const BASE_CONTEXT: UserContext = {
  campusId: "chitkara-pb",
  label: "Chitkara University Gate 1",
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

const CRUST_PATIO: DineoutVenueSummary = {
  id: "do_crust_patio_01",
  name: "The Crust Patio",
  locality: "Opposite Campus Gate 2",
  distanceKm: 0.6,
  walkTimeMins: 8,
  rating: 4.5,
  ratingCount: 1180,
  cuisines: ["Pizzas", "Cafe"],
  costForTwo: "₹400 for two",
  offerTitle: "Flat 25% Off Total Bill (Dineout + Student Rewards)",
  discountPercent: 25,
  menuItems: [
    { name: "Wood-Fired Margherita Pizza", price: 149, isVeg: true, tags: ["pizza", "veg pizza"] },
    { name: "Cajun Spiced Fries", price: 79, isVeg: true, tags: ["fries", "french fries"] }
  ],
  slots: [
    {
      slotId: "slot_cp_1930",
      itemId: "deal_cp_free_25",
      displayTime: "7:30 PM",
      reservationTime: "19:30",
      isFree: true,
      availableInventory: 6
    }
  ]
};

const BEST_DELIVERY: RankedCartResult = {
  cartCandidateId: "rest_ovenstory_01_cand_1",
  rank: 1,
  restaurantId: "rest_ovenstory_01",
  restaurantName: "OvenStory Campus Express",
  cuisines: ["Pizzas"],
  locality: "Campus Food Plaza",
  distanceKm: 2.4,
  etaMins: 28,
  restaurantRating: 4.4,
  ratingCount: 1420,
  is99StoreMatch: false,
  items: [],
  appliedCoupon: null,
  availableCouponsEvaluated: 2,
  bill: {
    itemSubtotal: 208,
    packagingFee: 15,
    deliveryFeeBase: 29,
    ecoSaverDiscount: 10,
    swiggyOneWaiver: 0,
    netDeliveryFee: 19,
    platformFee: 10,
    couponDiscount: 70,
    studentExtraDiscount: 0,
    foodGst: 7.65,
    platformGst: 1.8,
    deliveryGst: 3.42,
    totalTaxes: 12.87,
    grossWithoutDiscounts: 280.17,
    netPayable: 194.87,
    effectiveSavings: 85.3,
    savingsPercent: 30.4
  },
  score: {
    bayesianRating: 4.37,
    qualityScore: 71.6,
    budgetUtilizationScore: 99.9,
    discountEfficiencyScore: 87.0,
    compositeScore: 83.2,
    explanationTags: []
  },
  pricingStatus: "TRUEPRICE_ESTIMATED",
  priceLockExpiresAt: new Date().toISOString()
};

describe("DineoutComparator", () => {
  const intent = parseBudgetIntentDeterministically("veg pizza and fries under ₹200");

  it('surfaces The Crust Patio (₹179.55, 4.5★, 0.6km) alongside OvenStory (₹194.87, 4.4★) with triggerReason === "BOTH"', () => {
    const res = evaluateDineoutAlternatives({
      venues: [CRUST_PATIO],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 200,
      userContext: BASE_CONTEXT,
      bestDelivery: BEST_DELIVERY
    });

    expect(res.card).not.toBeNull();
    expect(res.card!.restaurantName).toBe("The Crust Patio");
    expect(res.card!.estimatedNetPayable).toBe(179.55);
    expect(res.card!.triggerReason).toBe("BOTH");
    expect(res.card!.savingsVsBestDelivery).toBe(15.32);
  });

  it('suppresses Dineout card when weatherCondition is "RAINY" or "LATE_NIGHT"', () => {
    const rainy = evaluateDineoutAlternatives({
      venues: [CRUST_PATIO],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 200,
      userContext: { ...BASE_CONTEXT, weatherCondition: "RAINY" },
      bestDelivery: BEST_DELIVERY
    });
    expect(rainy.card).toBeNull();
    expect(rainy.skippedReason).toContain("rain");

    const lateNight = evaluateDineoutAlternatives({
      venues: [CRUST_PATIO],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 200,
      userContext: { ...BASE_CONTEXT, weatherCondition: "LATE_NIGHT" },
      bestDelivery: BEST_DELIVERY
    });
    expect(lateNight.card).toBeNull();
    expect(lateNight.skippedReason).toContain("late hour");
  });

  it("suppresses Dineout card when venue distance exceeds max walkable threshold (1.5km)", () => {
    const farVenue: DineoutVenueSummary = { ...CRUST_PATIO, distanceKm: 2.2 };
    const res = evaluateDineoutAlternatives({
      venues: [farVenue],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 200,
      userContext: BASE_CONTEXT,
      bestDelivery: BEST_DELIVERY
    });
    expect(res.card).toBeNull();
  });

  it("returns honest LIVE_OFFER_ESTIMATE card without fake 20% discount when live venue has no menuItems", () => {
    const liveVenue: DineoutVenueSummary = {
      id: "live_do_99",
      name: "Ambala Spice Lounge",
      locality: "Sector 9",
      distanceKm: 0.9,
      walkTimeMins: 11,
      rating: 4.6,
      ratingCount: 340,
      cuisines: ["North Indian"],
      costForTwo: "₹700 for two",
      offerTitle: "Flat 15% off on total bill",
      discountPercent: 15,
      menuItems: [],
      slots: []
    };
    const res = evaluateDineoutAlternatives({
      venues: [liveVenue],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 200,
      userContext: { ...BASE_CONTEXT, mode: "LIVE_MCP" },
      bestDelivery: BEST_DELIVERY
    });

    expect(res.card).not.toBeNull();
    expect(res.card!.comparisonMode).toBe("LIVE_OFFER_ESTIMATE");
    expect(res.card!.estimatedNetPayable).toBe(0);
    expect(res.card!.estimatedDiscount).toBe(0);
    expect(res.card!.costForTwo).toBe("₹700 for two");
    expect(res.card!.dineoutOfferTitle).toBe("Flat 15% off on total bill");
  });
});
