import type {
  DietaryFilter,
  DineoutComparisonCard,
  DineoutDishItem,
  DineoutVenueSummary,
  DishIntent,
  RankedCartResult,
  UserContext
} from "../types.js";
import { round2 } from "./billCalculator.js";

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function matchDineoutDish(
  dish: DineoutDishItem,
  intent: DishIntent,
  dietary: DietaryFilter
): boolean {
  if (dietary === "VEG" && !dish.isVeg) return false;
  if (dietary === "NON_VEG" && intent.requiresNonVeg && dish.isVeg) return false;

  const nameNorm = normalizeText(dish.name);
  const tagsNorm = (dish.tags ?? []).map(normalizeText);
  const labelNorm = normalizeText(intent.label);

  if (tagsNorm.includes(labelNorm) || nameNorm.includes(labelNorm)) return true;
  return intent.keywords.some((kw) => {
    const k = normalizeText(kw);
    return k.length > 0 && (tagsNorm.includes(k) || nameNorm.includes(k));
  });
}

export interface EvaluateDineoutResult {
  card: DineoutComparisonCard | null;
  skippedReason?: string;
}

export function evaluateDineoutAlternatives(params: {
  venues: DineoutVenueSummary[];
  intents: DishIntent[];
  dietary: DietaryFilter;
  budgetCap: number;
  userContext: UserContext;
  bestDelivery: RankedCartResult | null;
}): EvaluateDineoutResult {
  const { venues, intents, dietary, budgetCap, userContext, bestDelivery } = params;

  const pref = userContext.fulfillmentPreference ?? "BOTH";
  if (pref === "DELIVERY") {
    return { card: null, skippedReason: "Delivery-only fulfillment selected." };
  }

  if (userContext.weatherCondition === "RAINY") {
    return {
      card: null,
      skippedReason: "Dineout walk-in hidden due to rain — showing delivery options only."
    };
  }

  if (userContext.weatherCondition === "LATE_NIGHT") {
    return {
      card: null,
      skippedReason: "Dineout walk-in hidden due to late hour — showing delivery options only."
    };
  }

  let bestCard: DineoutComparisonCard | null = null;

  for (const venue of venues) {
    if (venue.distanceKm > 1.5) continue;

    const freeSlot = venue.slots.find((s) => s.isFree && s.availableInventory > 0);
    const directionsUrl = `https://www.google.com/maps/dir/?api=1&origin=${userContext.latitude},${userContext.longitude}&destination=${encodeURIComponent(`${venue.name}, ${venue.locality}`)}&travelmode=walking`;
    const bestDelPrice = bestDelivery?.bill.netPayable ?? budgetCap;
    const bestDelRating = bestDelivery?.restaurantRating ?? 0;

    // Path A: Exact dish-level comparison (Sandbox / Local MCP or when menu items & free slots are known)
    if (venue.menuItems.length > 0 && freeSlot) {
      const matchedDishes: Array<{ name: string; price: number }> = [];
      let baseTotal = 0;
      let allMatched = true;

      for (const intent of intents) {
        const candidate = venue.menuItems
          .filter((d) => matchDineoutDish(d, intent, dietary))
          .sort((a, b) => a.price - b.price)[0];
        if (!candidate) {
          allMatched = false;
          break;
        }
        for (let q = 0; q < intent.quantity; q++) {
          matchedDishes.push({ name: candidate.name, price: candidate.price });
        }
        baseTotal += candidate.price * intent.quantity;
      }

      if (!allMatched || baseTotal <= 0) continue;

      const discountPct = venue.discountPercent ?? 0;
      const estimatedBaseTotal = round2(baseTotal);
      const estimatedDiscount = round2((estimatedBaseTotal * discountPct) / 100);
      const discounted = round2(Math.max(0, estimatedBaseTotal - estimatedDiscount));
      const estimatedGst = round2(discounted * 0.05);
      const estimatedNetPayable = round2(discounted + estimatedGst);

      if (estimatedNetPayable > budgetCap) continue;

      const lowerPrice = bestDelivery
        ? estimatedNetPayable <= bestDelPrice - 15
        : estimatedNetPayable <= budgetCap;
      const higherQuality = bestDelivery ? venue.rating >= bestDelRating + 0.1 : true;

      if (!lowerPrice && !higherQuality) continue;

      const triggerReason: DineoutComparisonCard["triggerReason"] =
        lowerPrice && higherQuality ? "BOTH" : lowerPrice ? "LOWER_PRICE" : "HIGHER_QUALITY";

      const card: DineoutComparisonCard = {
        restaurantId: venue.id,
        restaurantName: venue.name,
        locality: venue.locality,
        distanceKm: venue.distanceKm,
        walkTimeMins: venue.walkTimeMins,
        rating: venue.rating,
        ratingCount: venue.ratingCount,
        cuisines: venue.cuisines,
        comparisonMode: "DISH_MATCH",
        costForTwo: venue.costForTwo,
        availableDeals: venue.availableDeals,
        matchedDishes,
        dineoutOfferTitle: venue.offerTitle,
        estimatedBaseTotal,
        estimatedDiscount,
        estimatedGst,
        estimatedNetPayable,
        savingsVsBestDelivery: bestDelivery ? round2(bestDelPrice - estimatedNetPayable) : 0,
        ratingDeltaVsBestDelivery: bestDelivery ? round2(venue.rating - bestDelRating) : 0,
        triggerReason,
        nextAvailableSlot: {
          slotId: freeSlot.slotId,
          itemId: freeSlot.itemId,
          displayTime: freeSlot.displayTime,
          reservationTime: freeSlot.reservationTime,
          isFree: freeSlot.isFree
        },
        directionsUrl
      };

      if (!bestCard) {
        bestCard = card;
      } else if (
        (card.comparisonMode === "DISH_MATCH" && bestCard.comparisonMode !== "DISH_MATCH") ||
        (card.triggerReason === "BOTH" && bestCard.triggerReason !== "BOTH") ||
        (card.triggerReason === bestCard.triggerReason &&
          card.estimatedNetPayable < bestCard.estimatedNetPayable)
      ) {
        bestCard = card;
      }
      continue;
    }

    // Path B: Honest live offer-based card when Swiggy Dineout search returns no menuItems/slots
    // Never invent dish prices or fake 20% discounts!
    if (venue.menuItems.length === 0) {
      const hasRealOffer = Boolean(
        (venue.offerTitle && venue.offerTitle.trim().length > 0 && venue.offerTitle !== "Swiggy Dineout Offer") ||
          (venue.availableDeals && venue.availableDeals.length > 0) ||
          (venue.discountPercent !== undefined && venue.discountPercent > 0)
      );
      const higherQuality = bestDelivery ? venue.rating >= bestDelRating + 0.1 : venue.rating >= 4.0;
      if (!hasRealOffer && !higherQuality) continue;

      const card: DineoutComparisonCard = {
        restaurantId: venue.id,
        restaurantName: venue.name,
        locality: venue.locality,
        distanceKm: venue.distanceKm,
        walkTimeMins: venue.walkTimeMins,
        rating: venue.rating,
        ratingCount: venue.ratingCount,
        cuisines: venue.cuisines,
        comparisonMode: "LIVE_OFFER_ESTIMATE",
        costForTwo: venue.costForTwo,
        availableDeals: venue.availableDeals,
        matchedDishes: [],
        dineoutOfferTitle: venue.offerTitle || venue.availableDeals?.[0] || "Check live Dineout offers",
        estimatedBaseTotal: 0,
        estimatedDiscount: 0,
        estimatedGst: 0,
        estimatedNetPayable: 0,
        savingsVsBestDelivery: 0,
        ratingDeltaVsBestDelivery: bestDelivery ? round2(venue.rating - bestDelRating) : 0,
        triggerReason: higherQuality ? "HIGHER_QUALITY" : "LOWER_PRICE",
        nextAvailableSlot: freeSlot
          ? {
              slotId: freeSlot.slotId,
              itemId: freeSlot.itemId,
              displayTime: freeSlot.displayTime,
              reservationTime: freeSlot.reservationTime,
              isFree: freeSlot.isFree
            }
          : undefined,
        directionsUrl
      };

      if (!bestCard) {
        bestCard = card;
      } else if (
        bestCard.comparisonMode === "LIVE_OFFER_ESTIMATE" &&
        (card.rating > bestCard.rating ||
          (card.rating === bestCard.rating && card.distanceKm < bestCard.distanceKm))
      ) {
        bestCard = card;
      }
    }
  }

  return { card: bestCard };
}
