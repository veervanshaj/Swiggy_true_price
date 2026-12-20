import type {
  BillBreakdown,
  CartLeg,
  CartLineItem,
  CouponDefinition,
  DietaryFilter,
  DishIntent,
  MenuItemSummary,
  PriceTierLabel,
  RankedCartResult,
  RestaurantSummary,
  UserContext
} from "../types.js";
import { calculateDeliveryBill, round1, round2 } from "./billCalculator.js";
import { computeBayesianRating, scoreMultiLegCart } from "./compositeRanker.js";
import { optimizeCoupons } from "./couponOptimizer.js";
import { resolveDefaultItemCustomization } from "./customizationHelper.js";

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function matchScoreForIntent(item: MenuItemSummary, intent: DishIntent): number {
  const nameNorm = normalizeText(item.name);
  const tagsNorm = (item.tags ?? []).map(normalizeText);
  const labelNorm = normalizeText(intent.label);

  let bestScore = 0;

  if (tagsNorm.includes(labelNorm)) {
    bestScore = Math.max(bestScore, 100);
  }
  if (nameNorm.includes(labelNorm)) {
    bestScore = Math.max(bestScore, 90);
  }

  for (const kw of intent.keywords) {
    const kwNorm = normalizeText(kw);
    if (!kwNorm) continue;
    if (tagsNorm.includes(kwNorm)) {
      bestScore = Math.max(bestScore, 85);
    } else if (nameNorm.includes(kwNorm)) {
      bestScore = Math.max(bestScore, 75);
    } else {
      const tokens = kwNorm.split(" ").filter((t) => t.length >= 3);
      if (
        tokens.length > 0 &&
        tokens.every((t) => nameNorm.includes(t) || tagsNorm.some((tg) => tg.includes(t)))
      ) {
        bestScore = Math.max(bestScore, 60);
      }
    }
  }

  return bestScore;
}

export function isItemAllowedForIntent(
  item: MenuItemSummary,
  intent: DishIntent,
  dietary: DietaryFilter
): boolean {
  if (item.inStock !== 1) return false;
  if (dietary === "VEG" && !item.isVeg) return false;
  if (dietary === "NON_VEG" && intent.requiresNonVeg && item.isVeg) return false;
  return true;
}

function buildCartLineItems(
  selectedPairs: Array<{ item: MenuItemSummary; intent: DishIntent }>,
  isSingleCombo: boolean,
  allIntents: DishIntent[]
): CartLineItem[] {
  if (isSingleCombo && selectedPairs.length === 1) {
    const comboItem = selectedPairs[0].item;
    const cust = resolveDefaultItemCustomization(comboItem);
    const maxQty = Math.max(...allIntents.map((i) => i.quantity), 1);
    return [
      {
        menuItemId: comboItem.menuItemId,
        name: comboItem.name,
        quantity: maxQty,
        unitPrice: cust.unitPrice,
        isVeg: comboItem.isVeg,
        itemRating: comboItem.itemRating,
        variationId: cust.variationId,
        variationGroupId: cust.variationGroupId,
        variationLabel: cust.variationLabel,
        variantsV2: cust.variantsV2,
        hasVariants: comboItem.hasVariants ?? Boolean(cust.variationId || cust.variantsV2?.length),
        hasAddons: comboItem.hasAddons ?? Boolean(comboItem.addons?.length),
        priceModel: comboItem.priceModel,
        matchedIntentIds: allIntents.map((i) => i.id),
        isComboSku: true
      }
    ];
  }

  // Merge identical menuItemId selections cleanly
  const byId = new Map<string, CartLineItem>();
  for (const { item, intent } of selectedPairs) {
    const existing = byId.get(item.menuItemId);
    if (existing) {
      existing.quantity += intent.quantity;
      if (!existing.matchedIntentIds.includes(intent.id)) {
        existing.matchedIntentIds.push(intent.id);
      }
    } else {
      const cust = resolveDefaultItemCustomization(item);
      byId.set(item.menuItemId, {
        menuItemId: item.menuItemId,
        name: item.name,
        quantity: intent.quantity,
        unitPrice: cust.unitPrice,
        isVeg: item.isVeg,
        itemRating: item.itemRating,
        variationId: cust.variationId,
        variationGroupId: cust.variationGroupId,
        variationLabel: cust.variationLabel,
        variantsV2: cust.variantsV2,
        hasVariants: item.hasVariants ?? Boolean(cust.variationId || cust.variantsV2?.length),
        hasAddons: item.hasAddons ?? Boolean(item.addons?.length),
        priceModel: item.priceModel,
        matchedIntentIds: [intent.id],
        isComboSku: Boolean(item.isComboSku)
      });
    }
  }

  return Array.from(byId.values());
}

function buildCartLeg(params: {
  legIndex: number;
  restaurant: RestaurantSummary;
  coupons: CouponDefinition[];
  items: CartLineItem[];
  userContext: UserContext;
  platformFee: number;
  ecoSaverDiscountAmount: number;
}): { leg: CartLeg; nearThresholdHint?: string } {
  const { legIndex, restaurant, coupons, items, userContext, platformFee, ecoSaverDiscountAmount } =
    params;

  const itemSubtotal = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const couponOpt = optimizeCoupons({
    itemSubtotal,
    coupons,
    studentRewardsVerified: userContext.studentRewardsVerified,
    paymentMode: userContext.paymentMode
  });

  const bill = calculateDeliveryBill({
    itemSubtotal,
    packagingFee: restaurant.packagingFee,
    deliveryFeeBase: restaurant.deliveryFeeBase,
    distanceKm: restaurant.distanceKm,
    ecoSaverEnabled: userContext.ecoSaverEnabled,
    swiggyOneActive: userContext.swiggyOneActive,
    platformFee,
    ecoSaverDiscountAmount,
    couponDiscount: couponOpt.bestCoupon?.discountAmount ?? 0
  });

  const leg: CartLeg = {
    legIndex,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    cuisines: restaurant.cuisines,
    locality: restaurant.locality,
    distanceKm: restaurant.distanceKm,
    etaMins: restaurant.etaMins,
    restaurantRating: restaurant.rating,
    ratingCount: restaurant.ratingCount,
    bayesianRating: computeBayesianRating(restaurant.rating, restaurant.ratingCount),
    is99StoreMatch: Boolean(restaurant.is99StoreMatch),
    items,
    appliedCoupon: couponOpt.bestCoupon,
    availableCouponsEvaluated: couponOpt.evaluatedCount,
    bill,
    pricingStatus: "TRUEPRICE_ESTIMATED",
    exceedsSafetyCap: bill.netPayable > 1000
  };

  return { leg, nearThresholdHint: couponOpt.nearThresholdHint };
}

function aggregateLegBills(legs: CartLeg[]): BillBreakdown {
  if (legs.length === 1) return legs[0].bill;

  const sumField = (fn: (b: BillBreakdown) => number) =>
    round2(legs.reduce((acc, l) => acc + fn(l.bill), 0));

  const grossWithoutDiscounts = sumField((b) => b.grossWithoutDiscounts);
  const netPayable = sumField((b) => b.netPayable);
  const effectiveSavings = round2(Math.max(0, grossWithoutDiscounts - netPayable));
  const savingsPercent = round1((effectiveSavings / Math.max(1, grossWithoutDiscounts)) * 100);

  return {
    itemSubtotal: sumField((b) => b.itemSubtotal),
    packagingFee: sumField((b) => b.packagingFee),
    deliveryFeeBase: sumField((b) => b.deliveryFeeBase),
    ecoSaverDiscount: sumField((b) => b.ecoSaverDiscount),
    swiggyOneWaiver: sumField((b) => b.swiggyOneWaiver),
    netDeliveryFee: sumField((b) => b.netDeliveryFee),
    platformFee: sumField((b) => b.platformFee),
    couponDiscount: sumField((b) => b.couponDiscount),
    studentExtraDiscount: sumField((b) => b.studentExtraDiscount),
    foodGst: sumField((b) => b.foodGst),
    platformGst: sumField((b) => b.platformGst),
    deliveryGst: sumField((b) => b.deliveryGst),
    totalTaxes: sumField((b) => b.totalTaxes),
    grossWithoutDiscounts,
    netPayable,
    effectiveSavings,
    savingsPercent
  };
}

function buildRankedResultFromLegs(params: {
  cartCandidateId: string;
  legs: CartLeg[];
  budgetCap: number;
  priceLockExpiresAt: string;
}): RankedCartResult {
  const { cartCandidateId, legs, budgetCap, priceLockExpiresAt } = params;
  const bill = aggregateLegBills(legs);
  const score = scoreMultiLegCart({ legs, bill, budgetCap });
  const isSplitCart = legs.length > 1;
  const primary = legs[0];

  const totalSub = Math.max(
    1,
    legs.reduce((sum, l) => sum + l.bill.itemSubtotal, 0)
  );
  const weightedRating = round2(
    legs.reduce((sum, l) => sum + l.bill.itemSubtotal * l.restaurantRating, 0) / totalSub
  );

  return {
    cartCandidateId,
    rank: 0,
    isSplitCart,
    legs,
    restaurantId: primary.restaurantId,
    restaurantName: isSplitCart ? legs.map((l) => l.restaurantName).join(" + ") : primary.restaurantName,
    cuisines: Array.from(new Set(legs.flatMap((l) => l.cuisines))),
    locality: isSplitCart ? legs.map((l) => l.locality).join(" • ") : primary.locality,
    distanceKm: round2(Math.max(...legs.map((l) => l.distanceKm))),
    etaMins: Math.max(...legs.map((l) => l.etaMins)),
    restaurantRating: isSplitCart ? weightedRating : primary.restaurantRating,
    ratingCount: legs.reduce((sum, l) => sum + l.ratingCount, 0),
    is99StoreMatch: legs.every((l) => l.is99StoreMatch),
    items: legs.flatMap((l) => l.items),
    appliedCoupon: !isSplitCart
      ? primary.appliedCoupon
      : legs.find((l) => l.appliedCoupon)?.appliedCoupon ?? null,
    availableCouponsEvaluated: legs.reduce((sum, l) => sum + l.availableCouponsEvaluated, 0),
    bill,
    score,
    pricingStatus: "TRUEPRICE_ESTIMATED",
    priceLockExpiresAt
  };
}

export interface PairRestaurantCartsInput {
  restaurant: RestaurantSummary;
  menu: MenuItemSummary[];
  coupons: CouponDefinition[];
  intents: DishIntent[];
  dietary: DietaryFilter;
  budgetCap: number;
  userContext: UserContext;
  platformFee?: number;
  ecoSaverDiscountAmount?: number;
  priceLockExpiresAt: string;
}

export interface PairRestaurantCartsOutput {
  bestValid: RankedCartResult | null;
  bestNearMiss: RankedCartResult | null;
  validOptions: RankedCartResult[];
  candidatesEvaluated: number;
  rejectedOverBudgetCount: number;
}

export function pairRestaurantCarts(input: PairRestaurantCartsInput): PairRestaurantCartsOutput {
  const {
    restaurant,
    menu,
    coupons,
    intents,
    dietary,
    budgetCap,
    userContext,
    platformFee = 10,
    ecoSaverDiscountAmount = 10,
    priceLockExpiresAt
  } = input;

  if (restaurant.availabilityStatus !== "OPEN" || intents.length === 0) {
    return {
      bestValid: null,
      bestNearMiss: null,
      validOptions: [],
      candidatesEvaluated: 0,
      rejectedOverBudgetCount: 0
    };
  }

  const candidateLineSets: CartLineItem[][] = [];
  const seenKeys = new Set<string>();

  const pushCandidateSet = (lines: CartLineItem[]) => {
    const key = lines
      .map((l) => `${l.menuItemId}:${l.quantity}`)
      .sort()
      .join("|");
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      candidateLineSets.push(lines);
    }
  };

  // 1. Combo SKU fast-match
  if (intents.length > 1) {
    for (const item of menu) {
      if (item.inStock !== 1) continue;
      if (dietary === "VEG" && !item.isVeg) continue;
      if (dietary === "NON_VEG" && intents.some((i) => i.requiresNonVeg) && item.isVeg) continue;

      const coversAll = intents.every((intent) => matchScoreForIntent(item, intent) >= 60);
      if (coversAll && (item.isComboSku || intents.length >= 2)) {
        const lines = buildCartLineItems([{ item, intent: intents[0] }], true, intents);
        const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
        if (subtotal <= budgetCap * 1.55) {
          pushCandidateSet(lines);
        }
      }
    }
  }

  // 2. Multi-item combinatorial pairing (top 3 matches per intent)
  const perIntentTopItems: Array<Array<{ item: MenuItemSummary; intent: DishIntent }>> = [];
  let allIntentsMatched = true;

  for (const intent of intents) {
    const matches = menu
      .filter((item) => isItemAllowedForIntent(item, intent, dietary))
      .map((item) => ({ item, score: matchScoreForIntent(item, intent) }))
      .filter((entry) => entry.score >= 60 && entry.item.price * intent.quantity <= budgetCap * 1.45)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const ratingDiff = (b.item.itemRating ?? 4.0) - (a.item.itemRating ?? 4.0);
        if (ratingDiff !== 0) return ratingDiff;
        return a.item.price - b.item.price;
      })
      .slice(0, 3)
      .map((entry) => ({ item: entry.item, intent }));

    if (matches.length === 0) {
      allIntentsMatched = false;
      break;
    }
    perIntentTopItems.push(matches);
  }

  if (allIntentsMatched) {
    const combos: Array<Array<{ item: MenuItemSummary; intent: DishIntent }>> = [[]];
    for (const bucket of perIntentTopItems) {
      const next: Array<Array<{ item: MenuItemSummary; intent: DishIntent }>> = [];
      for (const acc of combos) {
        for (const choice of bucket) {
          next.push([...acc, choice]);
        }
      }
      combos.splice(0, combos.length, ...next);
      if (combos.length > 36) break;
    }

    for (const combo of combos.slice(0, 27)) {
      const lines = buildCartLineItems(combo, false, intents);
      const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
      if (subtotal <= budgetCap * 1.55) {
        pushCandidateSet(lines);
      }
    }
  }

  const validOptions: RankedCartResult[] = [];
  let bestValid: RankedCartResult | null = null;
  let bestNearMiss: RankedCartResult | null = null;
  let rejectedOverBudgetCount = 0;

  for (let idx = 0; idx < candidateLineSets.length; idx++) {
    const items = candidateLineSets[idx];
    const { leg, nearThresholdHint } = buildCartLeg({
      legIndex: 0,
      restaurant,
      coupons,
      items,
      userContext,
      platformFee,
      ecoSaverDiscountAmount
    });

    const candidate = buildRankedResultFromLegs({
      cartCandidateId: `${restaurant.id}_cand_${idx + 1}`,
      legs: [leg],
      budgetCap,
      priceLockExpiresAt
    });

    if (leg.bill.netPayable <= budgetCap) {
      validOptions.push(candidate);
      if (!bestValid || candidate.score.compositeScore > bestValid.score.compositeScore) {
        bestValid = candidate;
      }
    } else {
      rejectedOverBudgetCount += 1;
      if (leg.bill.netPayable <= budgetCap + 35) {
        let rescueHint = nearThresholdHint;
        let swOneRescuedTotal: number | undefined;
        if (!userContext.swiggyOneActive && leg.bill.itemSubtotal >= 149) {
          const swOneBill = calculateDeliveryBill({
            itemSubtotal: leg.bill.itemSubtotal,
            packagingFee: restaurant.packagingFee,
            deliveryFeeBase: restaurant.deliveryFeeBase,
            distanceKm: restaurant.distanceKm,
            ecoSaverEnabled: userContext.ecoSaverEnabled,
            swiggyOneActive: true,
            platformFee,
            ecoSaverDiscountAmount,
            couponDiscount: leg.appliedCoupon?.discountAmount ?? 0
          });
          if (swOneBill.netPayable <= budgetCap) {
            swOneRescuedTotal = swOneBill.netPayable;
            rescueHint = `Enable Swiggy One Free Delivery to drop total to ₹${swOneBill.netPayable.toFixed(2)}`;
          }
        }
        if (!rescueHint) {
          rescueHint = `Just ₹${(leg.bill.netPayable - budgetCap).toFixed(2)} above your ₹${budgetCap} cap`;
        }
        candidate.rescueHint = rescueHint;
        candidate.swOneRescuedTotal = swOneRescuedTotal;

        if (!bestNearMiss || candidate.bill.netPayable < bestNearMiss.bill.netPayable) {
          bestNearMiss = candidate;
        }
      }
    }
  }

  return {
    bestValid,
    bestNearMiss,
    validOptions,
    candidatesEvaluated: candidateLineSets.length,
    rejectedOverBudgetCount
  };
}

export interface RestaurantMenuBundle {
  restaurant: RestaurantSummary;
  menu: MenuItemSummary[];
  coupons: CouponDefinition[];
}

export interface MultiCartOptionsInput {
  bundles: RestaurantMenuBundle[];
  intents: DishIntent[];
  dietary: DietaryFilter;
  budgetCap: number;
  userContext: UserContext;
  platformFee?: number;
  ecoSaverDiscountAmount?: number;
  priceLockExpiresAt: string;
  maxResults?: number;
}

export interface MultiCartOptionsOutput {
  results: RankedCartResult[];
  nearMisses: RankedCartResult[];
  bestSmartPickCartId?: string;
  totalCartPairsEvaluated: number;
  rejectedOverBudgetCount: number;
}

function assignPriceTier(netPayable: number, budgetCap: number, isCheapest: boolean): PriceTierLabel {
  if (isCheapest) return "LOWEST_COST";
  const u = netPayable / Math.max(1, budgetCap);
  if (u <= 0.78) return "LOWEST_COST";
  if (u <= 0.92) return "MID_RANGE";
  return "NEAR_BUDGET_MAX";
}

export function generateMultiCartOptions(input: MultiCartOptionsInput): MultiCartOptionsOutput {
  const {
    bundles,
    intents,
    dietary,
    budgetCap,
    userContext,
    platformFee = 10,
    ecoSaverDiscountAmount = 10,
    priceLockExpiresAt,
    maxResults = 12
  } = input;

  const openBundles = bundles.filter((b) => b.restaurant.availabilityStatus === "OPEN");
  const singleStoreValid: RankedCartResult[] = [];
  const nearMissPool: RankedCartResult[] = [];
  let totalCartPairsEvaluated = 0;
  let rejectedOverBudgetCount = 0;

  // 1. Collect single-store options (up to 2 distinct pairings per store)
  for (const bundle of openBundles) {
    const single = pairRestaurantCarts({
      restaurant: bundle.restaurant,
      menu: bundle.menu,
      coupons: bundle.coupons,
      intents,
      dietary,
      budgetCap,
      userContext,
      platformFee,
      ecoSaverDiscountAmount,
      priceLockExpiresAt
    });

    totalCartPairsEvaluated += single.candidatesEvaluated;
    rejectedOverBudgetCount += single.rejectedOverBudgetCount;

    if (single.validOptions.length > 0) {
      // Keep up to 2 diverse options per single store (cheapest + highest composite score)
      const byPrice = [...single.validOptions].sort((a, b) => a.bill.netPayable - b.bill.netPayable);
      const byScore = [...single.validOptions].sort(
        (a, b) => b.score.compositeScore - a.score.compositeScore
      );
      const picked = [byScore[0]];
      if (byPrice[0] && byPrice[0].cartCandidateId !== byScore[0].cartCandidateId) {
        picked.push(byPrice[0]);
      } else if (byPrice[1]) {
        picked.push(byPrice[1]);
      }
      singleStoreValid.push(...picked.slice(0, 2));
    } else if (single.bestNearMiss) {
      nearMissPool.push(single.bestNearMiss);
    }
  }

  // 2. Bounded cross-store pairing (2 to 3 distinct stores) when 2+ intents exist
  const splitStoreValid: RankedCartResult[] = [];

  if (intents.length >= 2) {
    interface IntentMatchEntry {
      bundle: RestaurantMenuBundle;
      item: MenuItemSummary;
      intent: DishIntent;
      standaloneCostLowerBound: number;
    }

    const perIntentTopStores: IntentMatchEntry[][] = [];
    let everyIntentHasMatch = true;

    for (const intent of intents) {
      const storeBestForIntent: IntentMatchEntry[] = [];

      for (const bundle of openBundles) {
        const matchingItems = bundle.menu
          .filter((item) => isItemAllowedForIntent(item, intent, dietary))
          .map((item) => ({ item, matchScore: matchScoreForIntent(item, intent) }))
          .filter((entry) => entry.matchScore >= 60)
          .sort((a, b) => a.item.price - b.item.price || b.matchScore - a.matchScore);

        if (matchingItems.length === 0) continue;

        // Evaluate standalone all-in cost lower bound for the cheapest matching item at this store
        const cheapestItem = matchingItems[0].item;
        const [cheapestLine] = buildCartLineItems([{ item: cheapestItem, intent }], false, [intent]);
        const { leg } = buildCartLeg({
          legIndex: 0,
          restaurant: bundle.restaurant,
          coupons: bundle.coupons,
          items: [cheapestLine],
          userContext,
          platformFee,
          ecoSaverDiscountAmount
        });

        storeBestForIntent.push({
          bundle,
          item: cheapestItem,
          intent,
          standaloneCostLowerBound: leg.bill.netPayable
        });
      }

      if (storeBestForIntent.length === 0) {
        everyIntentHasMatch = false;
        break;
      }

      // Prune to top 5 stores per intent using standalone all-in cost lower bound
      storeBestForIntent.sort(
        (a, b) =>
          a.standaloneCostLowerBound - b.standaloneCostLowerBound ||
          b.bundle.restaurant.rating - a.bundle.restaurant.rating
      );
      perIntentTopStores.push(storeBestForIntent.slice(0, 5));
    }

    if (everyIntentHasMatch) {
      // Cross-join pruned top stores per intent
      const combinations: IntentMatchEntry[][] = [[]];
      for (const bucket of perIntentTopStores) {
        const next: IntentMatchEntry[][] = [];
        for (const acc of combinations) {
          for (const entry of bucket) {
            const candidate = [...acc, entry];
            // Early raw lower-bound prune
            const rawSum = candidate.reduce(
              (s, e) => s + e.item.price * e.intent.quantity,
              0
            );
            if (rawSum <= budgetCap * 1.45) {
              next.push(candidate);
            }
          }
        }
        combinations.splice(0, combinations.length, ...next);
        if (combinations.length > 150) break;
      }

      const seenSplitKeys = new Set<string>();

      for (const combo of combinations) {
        // Group items by restaurantId (never two legs for the same restaurantId!)
        const byRestaurant = new Map<
          string,
          { bundle: RestaurantMenuBundle; pairs: Array<{ item: MenuItemSummary; intent: DishIntent }> }
        >();

        for (const entry of combo) {
          const rId = entry.bundle.restaurant.id;
          const group = byRestaurant.get(rId);
          if (group) {
            group.pairs.push({ item: entry.item, intent: entry.intent });
          } else {
            byRestaurant.set(rId, {
              bundle: entry.bundle,
              pairs: [{ item: entry.item, intent: entry.intent }]
            });
          }
        }

        // Only keep 2–3 distinct restaurants for split carts (1-store handled above)
        if (byRestaurant.size < 2 || byRestaurant.size > 3) continue;

        const signature = Array.from(byRestaurant.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(
            ([rId, g]) =>
              `${rId}:${g.pairs
                .map((p) => `${p.item.menuItemId}x${p.intent.quantity}`)
                .sort()
                .join(",")}`
          )
          .join("|");

        if (seenSplitKeys.has(signature)) continue;
        seenSplitKeys.add(signature);
        totalCartPairsEvaluated += 1;

        const legs: CartLeg[] = [];
        let legIdx = 0;
        for (const group of byRestaurant.values()) {
          const lineItems = buildCartLineItems(group.pairs, false, intents);
          const { leg } = buildCartLeg({
            legIndex: legIdx++,
            restaurant: group.bundle.restaurant,
            coupons: group.bundle.coupons,
            items: lineItems,
            userContext,
            platformFee,
            ecoSaverDiscountAmount
          });
          legs.push(leg);
        }

        // Sort legs cheaply/consistently so primary store is deterministic
        legs.sort((a, b) => a.bill.netPayable - b.bill.netPayable);
        legs.forEach((l, i) => {
          l.legIndex = i;
        });

        const candidate = buildRankedResultFromLegs({
          cartCandidateId: `split_${legs.map((l) => l.restaurantId).join("_")}_${seenSplitKeys.size}`,
          legs,
          budgetCap,
          priceLockExpiresAt
        });

        if (candidate.bill.netPayable <= budgetCap) {
          splitStoreValid.push(candidate);
        } else {
          rejectedOverBudgetCount += 1;
          if (candidate.bill.netPayable <= budgetCap + 35) {
            // Check if Swiggy One rescues any leg with subtotal >= 149
            let swOneTotal = 0;
            let swOneChanged = false;
            for (const leg of legs) {
              if (!userContext.swiggyOneActive && leg.bill.itemSubtotal >= 149) {
                const origBundle = byRestaurant.get(leg.restaurantId)?.bundle;
                const resc = calculateDeliveryBill({
                  itemSubtotal: leg.bill.itemSubtotal,
                  packagingFee: origBundle?.restaurant.packagingFee,
                  deliveryFeeBase: origBundle?.restaurant.deliveryFeeBase,
                  distanceKm: leg.distanceKm,
                  ecoSaverEnabled: userContext.ecoSaverEnabled,
                  swiggyOneActive: true,
                  platformFee,
                  ecoSaverDiscountAmount,
                  couponDiscount: leg.appliedCoupon?.discountAmount ?? 0
                });
                swOneTotal += resc.netPayable;
                swOneChanged = true;
              } else {
                swOneTotal += leg.bill.netPayable;
              }
            }
            swOneTotal = round2(swOneTotal);
            if (swOneChanged && swOneTotal <= budgetCap) {
              candidate.swOneRescuedTotal = swOneTotal;
              candidate.rescueHint = `Enable Swiggy One Free Delivery to drop split total to ₹${swOneTotal.toFixed(2)}`;
            } else {
              candidate.rescueHint = `Split cart is ₹${(candidate.bill.netPayable - budgetCap).toFixed(2)} above your ₹${budgetCap} cap`;
            }
            nearMissPool.push(candidate);
          }
        }
      }
    }
  }

  // 3. Merge, deduplicate, enforce diversity caps, and sort CHEAP_TO_MAX
  const allValid = [...singleStoreValid, ...splitStoreValid].sort((a, b) => {
    if (a.bill.netPayable !== b.bill.netPayable) {
      return a.bill.netPayable - b.bill.netPayable;
    }
    if (a.isSplitCart !== b.isSplitCart) {
      return a.isSplitCart ? 1 : -1;
    }
    return b.score.compositeScore - a.score.compositeScore;
  });

  const selected: RankedCartResult[] = [];
  const singleStoreCounts = new Map<string, number>();
  const splitPrimaryCounts = new Map<string, number>();
  const seenCartSignatures = new Set<string>();

  for (const cand of allValid) {
    if (selected.length >= maxResults) break;

    const sig = cand.legs
      .map((l) => `${l.restaurantId}:${l.items.map((i) => `${i.menuItemId}x${i.quantity}`).join(",")}`)
      .sort()
      .join("|");
    if (seenCartSignatures.has(sig)) continue;

    if (!cand.isSplitCart) {
      const count = singleStoreCounts.get(cand.restaurantId) ?? 0;
      if (count >= 2) continue;
      singleStoreCounts.set(cand.restaurantId, count + 1);
    } else {
      const primaryId = cand.legs[0].restaurantId;
      const count = splitPrimaryCounts.get(primaryId) ?? 0;
      if (count >= 2) continue;
      splitPrimaryCounts.set(primaryId, count + 1);
    }

    seenCartSignatures.add(sig);
    selected.push(cand);
  }

  // Assign rank & priceTier along the Cheap -> Max ladder
  selected.forEach((item, idx) => {
    item.rank = idx + 1;
    item.priceTier = assignPriceTier(item.bill.netPayable, budgetCap, idx === 0);
  });

  // Identify TruePrice Best Quality Pick (highest compositeScore among valid results)
  let bestSmartPickCartId: string | undefined;
  if (selected.length > 0) {
    const bestSmart = [...selected].sort(
      (a, b) => b.score.compositeScore - a.score.compositeScore
    )[0];
    bestSmartPickCartId = bestSmart.cartCandidateId;
  }

  nearMissPool.sort((a, b) => a.bill.netPayable - b.bill.netPayable);

  return {
    results: selected,
    nearMisses: nearMissPool.slice(0, 4),
    bestSmartPickCartId,
    totalCartPairsEvaluated,
    rejectedOverBudgetCount
  };
}
