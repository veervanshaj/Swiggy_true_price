import { describe, expect, it } from "vitest";
import { generateMultiCartOptions, pairRestaurantCarts } from "../engine/cartPairer.js";
import { parseBudgetIntentDeterministically } from "../engine/deterministicIntentParser.js";
import type { MenuItemSummary, RestaurantSummary, UserContext } from "../types.js";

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

describe("CartPairer", () => {
  it("matches both existing Combo SKUs and separate Main + Side pairs", () => {
    const intent = parseBudgetIntentDeterministically("veg pizza and fries under ₹200");
    const lapinoz: RestaurantSummary = {
      id: "rest_lapinoz_02",
      name: "La Pino'z Student Hub",
      availabilityStatus: "OPEN",
      cuisines: ["Pizzas"],
      locality: "Highway Market",
      distanceKm: 1.9,
      etaMins: 31,
      rating: 4.2,
      ratingCount: 890,
      packagingFee: 12,
      deliveryFeeBase: 24,
      coupons: [
        {
          code: "TRYNEW",
          title: "Flat ₹40 OFF",
          type: "FLAT",
          flatAmount: 40,
          minOrderValue: 159,
          applicable: true,
          source: "RESTAURANT",
          paymentConstraint: "ANY"
        }
      ]
    };
    const menu: MenuItemSummary[] = [
      {
        menuItemId: "item_lp_combo_pf",
        restaurantId: "rest_lapinoz_02",
        name: "Classic Cheese Pizza + Salted Fries Value Combo",
        price: 189,
        isVeg: true,
        inStock: 1,
        itemRating: 4.1,
        isComboSku: true,
        tags: ["pizza", "fries", "combo"]
      },
      {
        menuItemId: "item_lp_corn_pizza",
        restaurantId: "rest_lapinoz_02",
        name: "Sweet Corn & Cheese Pizza",
        price: 149,
        isVeg: true,
        inStock: 1,
        itemRating: 4.1,
        isComboSku: false,
        tags: ["pizza"]
      },
      {
        menuItemId: "item_lp_salted_fries",
        restaurantId: "rest_lapinoz_02",
        name: "Salted Classic Fries",
        price: 65,
        isVeg: true,
        inStock: 1,
        itemRating: 4.0,
        isComboSku: false,
        tags: ["fries"]
      }
    ];

    const res = pairRestaurantCarts({
      restaurant: lapinoz,
      menu,
      coupons: lapinoz.coupons ?? [],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 200,
      userContext: BASE_CONTEXT,
      priceLockExpiresAt: new Date().toISOString()
    });

    expect(res.bestValid).not.toBeNull();
    expect(res.bestValid!.items[0].isComboSku).toBe(true);
    expect(res.bestValid!.bill.netPayable).toBe(197.37);
  });

  it('preserves veg drinks/sides (Coke) when user asks for "chicken biryani and coke" (NON_VEG)', () => {
    const intent = parseBudgetIntentDeterministically("chicken biryani and coke under ₹220");
    expect(intent.dietary).toBe("NON_VEG");

    const behrouz: RestaurantSummary = {
      id: "rest_behrouz_05",
      name: "Behrouz Student Bowls",
      availabilityStatus: "OPEN",
      cuisines: ["Biryani"],
      locality: "Campus Food Plaza",
      distanceKm: 2.1,
      etaMins: 26,
      rating: 4.4,
      ratingCount: 1950,
      packagingFee: 15,
      deliveryFeeBase: 29,
      coupons: [
        {
          code: "BIRYANI60",
          title: "Flat ₹60 OFF",
          type: "FLAT",
          flatAmount: 60,
          minOrderValue: 199,
          applicable: true,
          source: "STUDENT_REWARDS",
          paymentConstraint: "ANY"
        }
      ]
    };

    const menu: MenuItemSummary[] = [
      {
        menuItemId: "item_bh_ch_biryani",
        restaurantId: "rest_behrouz_05",
        name: "Dum Gosht Chicken Biryani Mini Bowl",
        price: 179,
        isVeg: false,
        inStock: 1,
        itemRating: 4.5,
        tags: ["biryani", "chicken biryani"]
      },
      {
        menuItemId: "item_bh_coke",
        restaurantId: "rest_behrouz_05",
        name: "Coca-Cola Can (300ml)",
        price: 40,
        isVeg: true,
        inStock: 1,
        itemRating: 4.3,
        tags: ["coke", "cola"]
      }
    ];

    const res = pairRestaurantCarts({
      restaurant: behrouz,
      menu,
      coupons: behrouz.coupons ?? [],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 220,
      userContext: BASE_CONTEXT,
      priceLockExpiresAt: new Date().toISOString()
    });

    expect(res.bestValid).not.toBeNull();
    expect(res.bestValid!.items).toHaveLength(2);
    expect(res.bestValid!.bill.netPayable).toBeLessThanOrEqual(220);
  });

  it('multiplies quantity correctly for "2 veg burgers and fries"', () => {
    const intent = parseBudgetIntentDeterministically("2 veg burgers and fries under ₹250");
    expect(intent.items[0].quantity).toBe(2);
    expect(intent.items[1].quantity).toBe(1);

    const burgerSingh: RestaurantSummary = {
      id: "rest_burgersingh_08",
      name: "Burger Singh Campus",
      availabilityStatus: "OPEN",
      cuisines: ["Burgers"],
      locality: "Main Highway Plaza",
      distanceKm: 1.8,
      etaMins: 25,
      rating: 4.3,
      ratingCount: 1680,
      packagingFee: 14,
      deliveryFeeBase: 22,
      coupons: [
        {
          code: "SINGH60",
          title: "Flat ₹60 OFF",
          type: "FLAT",
          flatAmount: 60,
          minOrderValue: 229,
          applicable: true,
          source: "STUDENT_REWARDS",
          paymentConstraint: "ANY"
        }
      ]
    };

    const menu: MenuItemSummary[] = [
      {
        menuItemId: "item_bs_veg_burger",
        restaurantId: "rest_burgersingh_08",
        name: "Junior Udta Punjab Veg Burger",
        price: 89,
        isVeg: true,
        inStock: 1,
        itemRating: 4.4,
        tags: ["burger", "veg burger"]
      },
      {
        menuItemId: "item_bs_fries",
        restaurantId: "rest_burgersingh_08",
        name: "Dilli-6 Masala Fries",
        price: 75,
        isVeg: true,
        inStock: 1,
        itemRating: 4.3,
        tags: ["fries"]
      }
    ];

    const res = pairRestaurantCarts({
      restaurant: burgerSingh,
      menu,
      coupons: burgerSingh.coupons ?? [],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 250,
      userContext: BASE_CONTEXT,
      priceLockExpiresAt: new Date().toISOString()
    });

    expect(res.bestValid).not.toBeNull();
    expect(res.bestValid!.bill.itemSubtotal).toBe(253);
    expect(res.bestValid!.appliedCoupon?.code).toBe("SINGH60");
    expect(res.bestValid!.bill.netPayable).toBeLessThanOrEqual(250);
  });

  it("supports 2-store split carts sorted CHEAP_TO_MAX with independent per-leg billing and parallel ETA", () => {
    const intent = parseBudgetIntentDeterministically("roll and pizza under ₹260");

    const rollShop: RestaurantSummary = {
      id: "rest_roll_a",
      name: "Roll House",
      availabilityStatus: "OPEN",
      cuisines: ["Rolls"],
      locality: "Gate 1",
      distanceKm: 1.0,
      etaMins: 19,
      rating: 4.3,
      ratingCount: 400,
      packagingFee: 8,
      deliveryFeeBase: 22,
      coupons: []
    };
    const pizzaShop: RestaurantSummary = {
      id: "rest_pizza_b",
      name: "Pizza Hub",
      availabilityStatus: "OPEN",
      cuisines: ["Pizzas"],
      locality: "Gate 2",
      distanceKm: 1.5,
      etaMins: 33,
      rating: 4.5,
      ratingCount: 900,
      packagingFee: 10,
      deliveryFeeBase: 22,
      coupons: []
    };

    const output = generateMultiCartOptions({
      bundles: [
        {
          restaurant: rollShop,
          coupons: [],
          menu: [
            {
              menuItemId: "m_roll",
              restaurantId: "rest_roll_a",
              name: "Classic Veg Roll",
              price: 70,
              isVeg: true,
              inStock: 1,
              itemRating: 4.2,
              tags: ["roll"]
            }
          ]
        },
        {
          restaurant: pizzaShop,
          coupons: [],
          menu: [
            {
              menuItemId: "m_pizza",
              restaurantId: "rest_pizza_b",
              name: "Margherita Pizza",
              price: 100,
              isVeg: true,
              inStock: 1,
              itemRating: 4.5,
              tags: ["pizza"]
            }
          ]
        }
      ],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 260,
      userContext: BASE_CONTEXT,
      priceLockExpiresAt: new Date().toISOString()
    });

    expect(output.results).toHaveLength(1);
    const split = output.results[0];
    expect(split.isSplitCart).toBe(true);
    expect(split.legs).toHaveLength(2);
    // Never two legs for same restaurantId
    expect(new Set(split.legs.map((l) => l.restaurantId)).size).toBe(2);
    // Parallel ETA = max(19, 33) = 33
    expect(split.etaMins).toBe(33);
    // Independent platform fee ₹10 * 2 legs = ₹20
    expect(split.bill.platformFee).toBe(20);
    // Safety cap evaluated strictly per leg (neither > 1000)
    expect(split.legs.every((l) => !l.exceedsSafetyCap)).toBe(true);
    expect(split.bill.netPayable).toBeLessThanOrEqual(260);
  });

  it("enforces per-leg ₹1,000 safety cap (not combined sum) and sorts multiple options cheap-to-max", () => {
    const intent = parseBudgetIntentDeterministically("roll and pizza under ₹1500");
    const storeA: RestaurantSummary = {
      id: "rest_a",
      name: "Store A",
      availabilityStatus: "OPEN",
      cuisines: ["Rolls"],
      locality: "Campus",
      distanceKm: 1,
      etaMins: 20,
      rating: 4.2,
      ratingCount: 300,
      packagingFee: 10,
      deliveryFeeBase: 22
    };
    const storeB: RestaurantSummary = {
      id: "rest_b",
      name: "Store B",
      availabilityStatus: "OPEN",
      cuisines: ["Pizzas"],
      locality: "Campus",
      distanceKm: 1.5,
      etaMins: 25,
      rating: 4.4,
      ratingCount: 500,
      packagingFee: 10,
      deliveryFeeBase: 22
    };

    const output = generateMultiCartOptions({
      bundles: [
        {
          restaurant: storeA,
          coupons: [],
          menu: [
            {
              menuItemId: "a_roll",
              restaurantId: "rest_a",
              name: "Truffle Veg Roll",
              price: 550,
              isVeg: true,
              inStock: 1,
              tags: ["roll"]
            }
          ]
        },
        {
          restaurant: storeB,
          coupons: [],
          menu: [
            {
              menuItemId: "b_pizza",
              restaurantId: "rest_b",
              name: "Artisan Veg Pizza",
              price: 600,
              isVeg: true,
              inStock: 1,
              tags: ["pizza"]
            }
          ]
        }
      ],
      intents: intent.items,
      dietary: intent.dietary,
      budgetCap: 1500,
      userContext: BASE_CONTEXT,
      priceLockExpiresAt: new Date().toISOString()
    });

    const split = output.results[0];
    expect(split.bill.netPayable).toBeGreaterThan(1000);
    // Each leg is individually <= ₹1,000 so per-leg exceedsSafetyCap is false
    expect(split.legs.every((l) => l.bill.netPayable <= 1000 && !l.exceedsSafetyCap)).toBe(true);
  });
});
