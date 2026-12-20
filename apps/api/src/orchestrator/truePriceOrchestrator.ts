import { randomUUID } from "crypto";
import {
  evaluateDineoutAlternatives,
  generateMultiCartOptions,
  isItemAllowedForIntent,
  matchScoreForIntent,
  round2,
  scoreMultiLegCart,
  type CouponDefinition,
  type DineoutVenueSummary,
  type MenuItemSummary,
  type ParsedBudgetIntent,
  type RankedCartResult,
  type RestaurantMenuBundle,
  type RestaurantSummary,
  type SearchStreamStepEvent,
  type TruePriceSearchResponse,
  type UserContext
} from "@swiggy-trueprice/shared";
import { config } from "../config.js";
import { parseIntentWithFallback } from "../llm/intentService.js";
import { LiveSwiggyMcpProvider } from "../mcp/liveSwiggyMcpProvider.js";
import { emptyOAuthSession, type IOAuthTokenSession } from "../mcp/oauthManager.js";
import {
  AuthRequiredError,
  RateLimitError,
  type ISwiggyMcpProvider
} from "../mcp/provider.interface.js";
import { CampusSandboxMcpProvider } from "../mcp/sandboxMcpProvider.js";
import { McpTraceCollector } from "../mcp/traceCollector.js";

let cachedLocalMcpAvailable: { value: boolean; checkedAt: number } | null = null;

export async function isLocalMcpServerAvailable(): Promise<boolean> {
  if (process.env.DISABLE_LOCAL_MCP === "true") {
    return false;
  }
  if (process.env.VITEST && process.env.FORCE_LOCAL_MCP !== "true") {
    return false;
  }
  const now = Date.now();
  if (cachedLocalMcpAvailable && now - cachedLocalMcpAvailable.checkedAt < 10_000) {
    return cachedLocalMcpAvailable.value;
  }
  try {
    const healthUrl = config.localFoodMcpUrl.replace(/\/food\/?$/, "/health");
    const res = await fetch(healthUrl, { signal: AbortSignal.timeout(500) });
    const ok = res.ok;
    cachedLocalMcpAvailable = { value: ok, checkedAt: now };
    return ok;
  } catch {
    cachedLocalMcpAvailable = { value: false, checkedAt: now };
    return false;
  }
}

export async function createMcpProvider(
  mode: UserContext["mode"],
  trace?: McpTraceCollector,
  oauthSession: IOAuthTokenSession = emptyOAuthSession
): Promise<ISwiggyMcpProvider> {
  if (mode === "LIVE_MCP") {
    return new LiveSwiggyMcpProvider(trace, oauthSession, undefined, {
      mode: "LIVE_MCP",
      foodUrl: config.swiggyFoodMcpUrl,
      dineoutUrl: config.swiggyDineoutMcpUrl,
      useOAuth: true,
      scopeKey: oauthSession.getScopeKey()
    });
  }

  const localUp = await isLocalMcpServerAvailable();
  if (localUp) {
    return new LiveSwiggyMcpProvider(trace, emptyOAuthSession, undefined, {
      mode: "SANDBOX",
      foodUrl: config.localFoodMcpUrl,
      dineoutUrl: config.localDineoutMcpUrl,
      useOAuth: false,
      politeDelayMs: 0,
      scopeKey: "local"
    });
  }

  return new CampusSandboxMcpProvider(trace);
}

function throwIfFatalDiscoveryError(errors: unknown[]): void {
  for (const err of errors) {
    if (err instanceof RateLimitError || err instanceof AuthRequiredError) {
      throw err;
    }
  }
  if (errors.length > 0 && errors[0] instanceof Error) {
    throw errors[0];
  }
}

function selectBalancedRestaurantIds(params: {
  discoveredItems: Map<string, MenuItemSummary[]>;
  restaurantsByIntent: Map<string, string[]>;
  intentIds: string[];
  maxTotal: number;
  perIntentCap: number;
}): { selectedIds: string[]; enrichIds: string[] } {
  const { discoveredItems, restaurantsByIntent, intentIds, maxTotal, perIntentCap } = params;

  // Count how many distinct dish intents each restaurant appeared in
  const intentHitCounts = new Map<string, number>();
  for (const intentId of intentIds) {
    const uniqueForIntent = new Set(restaurantsByIntent.get(intentId) ?? []);
    for (const rId of uniqueForIntent) {
      intentHitCounts.set(rId, (intentHitCounts.get(rId) ?? 0) + 1);
    }
  }

  const selectedSet = new Set<string>();
  const addId = (rId: string) => {
    if (selectedSet.size < maxTotal && discoveredItems.has(rId)) {
      selectedSet.add(rId);
    }
  };

  // 1. Prioritize overlapping restaurants that already matched 2+ dish intents (best 1-store candidates)
  const overlapping = Array.from(intentHitCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([rId]) => rId);
  for (const rId of overlapping) addId(rId);

  // 2. Round-robin across every dish intent up to perIntentCap so no dish gets starved out!
  for (let round = 0; round < perIntentCap && selectedSet.size < maxTotal; round++) {
    for (const intentId of intentIds) {
      const list = restaurantsByIntent.get(intentId) ?? [];
      if (list[round]) {
        addId(list[round]);
      }
      if (selectedSet.size >= maxTotal) break;
    }
  }

  // 3. Fill any remaining slots with any extra discovered stores
  for (const rId of discoveredItems.keys()) {
    if (selectedSet.size >= maxTotal) break;
    addId(rId);
  }

  const selectedIds = Array.from(selectedSet);
  // Enrich overlapping or first-bucket candidates (for missing sides) up to 3 in LIVE_MCP
  const enrichIds = selectedIds.filter((rId) => (intentHitCounts.get(rId) ?? 0) >= 2 || overlapping.length === 0);
  return { selectedIds, enrichIds };
}

export async function runTruePriceSearch(params: {
  query: string;
  context: UserContext;
  intentOverride?: Partial<ParsedBudgetIntent>;
  sessionId?: string;
  oauthSession?: IOAuthTokenSession;
  onStep?: (step: SearchStreamStepEvent) => void;
}): Promise<TruePriceSearchResponse> {
  const pipelineStart = performance.now();
  const requestId = randomUUID();
  const computedAt = new Date().toISOString();
  const priceLockExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  const trace = new McpTraceCollector();
  const provider = await createMcpProvider(params.context.mode, trace, params.oauthSession);
  const effectiveContext: UserContext = {
    ...params.context,
    fulfillmentPreference:
      params.intentOverride?.fulfillmentPreference ?? params.context.fulfillmentPreference ?? "BOTH"
  };

  // Stage 0: Intent Parsing
  const stage0Start = performance.now();
  const parsedBase = await parseIntentWithFallback(params.query);
  const intent: ParsedBudgetIntent = {
    ...parsedBase,
    ...params.intentOverride,
    items: params.intentOverride?.items?.length ? params.intentOverride.items : parsedBase.items
  };
  if (params.intentOverride?.fulfillmentPreference) {
    effectiveContext.fulfillmentPreference = params.intentOverride.fulfillmentPreference;
  }

  trace.record({
    server: "trueprice-engine",
    toolName: "intent_parser",
    mode: effectiveContext.mode,
    durationMs: Math.max(1, Math.round(performance.now() - stage0Start)),
    status: "OK",
    summary: `Parsed ${intent.items.length} dish(es), ₹${intent.budgetCapInr} cap, dietary=${intent.dietary}`,
    argsPreview: { query: params.query },
    resultPreview: {
      items: intent.items.map((i) => `${i.quantity}x ${i.label}`),
      budgetCapInr: intent.budgetCapInr,
      parserUsed: intent.parserUsed
    }
  });

  params.onStep?.({
    step: "INTENT_PARSED",
    label: `Parsed ${intent.items.length} item${intent.items.length > 1 ? "s" : ""} & ₹${intent.budgetCapInr} cap`,
    detail: intent.items.map((i) => `${i.quantity}× ${i.label}`).join(" + "),
    durationMs: Math.max(1, Math.round(performance.now() - stage0Start))
  });

  // Stage 1: Discovery
  const vegOnly = intent.dietary === "VEG";
  const isLiveSwiggy = effectiveContext.mode === "LIVE_MCP";

  const discoveredItems = new Map<string, MenuItemSummary[]>();
  const restaurantsByIntent = new Map<string, string[]>();
  const restaurantMap = new Map<string, RestaurantSummary>();
  let dineoutVenues: DineoutVenueSummary[] = [];
  let liveDineoutNote: string | undefined;

  const pushMenuItems = (items: MenuItemSummary[], intentId?: string) => {
    for (const item of items) {
      if (!item.restaurantId) continue;
      const list = discoveredItems.get(item.restaurantId) ?? [];
      if (!list.some((existing) => existing.menuItemId === item.menuItemId)) {
        list.push(item);
      }
      discoveredItems.set(item.restaurantId, list);

      if (intentId) {
        const restList = restaurantsByIntent.get(intentId) ?? [];
        if (!restList.includes(item.restaurantId)) {
          restList.push(item.restaurantId);
          restaurantsByIntent.set(intentId, restList);
        }
      }
    }
  };

  if (isLiveSwiggy) {
    const restList = await provider.searchRestaurants({
      query: intent.items[0]?.label ?? params.query,
      addressId: effectiveContext.addressId,
      lat: effectiveContext.latitude,
      lng: effectiveContext.longitude
    });
    for (const r of restList) {
      restaurantMap.set(r.id, r);
    }

    const menuErrors: unknown[] = [];
    for (const item of intent.items) {
      try {
        let items = await provider.searchMenu({
          query: item.label,
          addressId: effectiveContext.addressId,
          lat: effectiveContext.latitude,
          lng: effectiveContext.longitude,
          vegOnly
        });
        if (items.length === 0) {
          const fallbackKeyword = item.keywords.find(
            (kw) => kw.trim().toLowerCase() !== item.label.trim().toLowerCase()
          );
          if (fallbackKeyword) {
            items = await provider.searchMenu({
              query: fallbackKeyword,
              addressId: effectiveContext.addressId,
              lat: effectiveContext.latitude,
              lng: effectiveContext.longitude,
              vegOnly
            });
          }
        }
        pushMenuItems(items, item.id);
      } catch (err) {
        if (err instanceof RateLimitError || err instanceof AuthRequiredError) {
          throw err;
        }
        menuErrors.push(err);
      }
    }

    if (discoveredItems.size === 0 && menuErrors.length > 0) {
      throwIfFatalDiscoveryError(menuErrors);
    }
  } else {
    const menuSearchPromises = intent.items.map(async (item) => {
      let items = await provider.searchMenu({
        query: item.label,
        addressId: effectiveContext.addressId,
        lat: effectiveContext.latitude,
        lng: effectiveContext.longitude,
        vegOnly
      });
      if (items.length === 0) {
        const fallbackKeyword = item.keywords.find(
          (kw) => kw.trim().toLowerCase() !== item.label.trim().toLowerCase()
        );
        if (fallbackKeyword) {
          items = await provider.searchMenu({
            query: fallbackKeyword,
            addressId: effectiveContext.addressId,
            lat: effectiveContext.latitude,
            lng: effectiveContext.longitude,
            vegOnly
          });
        }
      }
      return { intentId: item.id, items };
    });

    if (intent.items.length > 1) {
      menuSearchPromises.push(
        provider
          .searchMenu({
            query: `${intent.items.map((i) => i.label).join(" ")} combo`,
            addressId: effectiveContext.addressId,
            lat: effectiveContext.latitude,
            lng: effectiveContext.longitude,
            vegOnly
          })
          .then((items) => ({ intentId: undefined as unknown as string, items }))
      );
    }

    const dineoutPromise =
      effectiveContext.fulfillmentPreference !== "DELIVERY" && effectiveContext.weatherCondition === "CLEAR"
        ? provider.searchDineout({
            query: intent.items[0]?.label ?? params.query,
            lat: effectiveContext.latitude,
            lng: effectiveContext.longitude
          })
        : Promise.resolve([] as DineoutVenueSummary[]);

    const restaurantListPromise = provider.searchRestaurants({
      query: intent.items[0]?.label ?? params.query,
      addressId: effectiveContext.addressId,
      lat: effectiveContext.latitude,
      lng: effectiveContext.longitude
    });

    const [menuSettled, dineoutSettled, restSettled] = await Promise.all([
      Promise.allSettled(menuSearchPromises),
      Promise.allSettled([dineoutPromise]),
      Promise.allSettled([restaurantListPromise])
    ]);

    const errors: unknown[] = [];
    for (const settled of menuSettled) {
      if (settled.status === "fulfilled") {
        pushMenuItems(settled.value.items, settled.value.intentId);
      } else {
        errors.push(settled.reason);
      }
    }

    if (restSettled[0]?.status === "fulfilled") {
      for (const r of restSettled[0].value) {
        restaurantMap.set(r.id, r);
      }
    } else if (restSettled[0]?.status === "rejected") {
      errors.push(restSettled[0].reason);
    }

    if (discoveredItems.size === 0 && restaurantMap.size === 0 && errors.length > 0) {
      throwIfFatalDiscoveryError(errors);
    }

    if (dineoutSettled[0]?.status === "fulfilled") {
      dineoutVenues = dineoutSettled[0].value;
    }
  }

  // Balanced per-intent store selection so Dish 1 never starves Dish 2's restaurants!
  const { selectedIds, enrichIds } = selectBalancedRestaurantIds({
    discoveredItems,
    restaurantsByIntent,
    intentIds: intent.items.map((i) => i.id),
    maxTotal: isLiveSwiggy ? 14 : 18,
    perIntentCap: 5
  });

  const restaurantIdsToEnrich = isLiveSwiggy ? enrichIds.slice(0, 3) : selectedIds.slice(0, 12);

  const enrichedMenus = new Map<
    string,
    { items: MenuItemSummary[]; coupons: CouponDefinition[]; restaurant?: RestaurantSummary }
  >();

  if (isLiveSwiggy) {
    for (const restaurantId of restaurantIdsToEnrich) {
      try {
        const res = await provider.getRestaurantMenu({
          restaurantId,
          addressId: effectiveContext.addressId,
          lat: effectiveContext.latitude,
          lng: effectiveContext.longitude
        });
        enrichedMenus.set(restaurantId, res);
        if (res.restaurant) {
          restaurantMap.set(restaurantId, res.restaurant);
        }
      } catch (err) {
        if (err instanceof RateLimitError || err instanceof AuthRequiredError) {
          throw err;
        }
      }
    }

    if (
      effectiveContext.fulfillmentPreference !== "DELIVERY" &&
      effectiveContext.weatherCondition === "CLEAR"
    ) {
      try {
        dineoutVenues = await provider.searchDineout({
          query: intent.items[0]?.label ?? params.query,
          lat: effectiveContext.latitude,
          lng: effectiveContext.longitude
        });
      } catch (err) {
        if (err instanceof RateLimitError) {
          liveDineoutNote = "Dineout check skipped due to Swiggy rate limit (Food results shown).";
        }
      }
    }
  } else {
    const enrichResults = await Promise.allSettled(
      restaurantIdsToEnrich.map((restaurantId) =>
        provider.getRestaurantMenu({
          restaurantId,
          addressId: effectiveContext.addressId,
          lat: effectiveContext.latitude,
          lng: effectiveContext.longitude
        })
      )
    );
    restaurantIdsToEnrich.forEach((restaurantId, idx) => {
      const res = enrichResults[idx];
      if (res?.status === "fulfilled") {
        enrichedMenus.set(restaurantId, res.value);
        if (res.value.restaurant) {
          restaurantMap.set(restaurantId, res.value.restaurant);
        }
      }
    });
  }

  params.onStep?.({
    step: "DISCOVERING_MENUS",
    label: `Scanned ${selectedIds.length} open store${selectedIds.length === 1 ? "" : "s"} across ${intent.items.length} dish${intent.items.length === 1 ? "" : "es"}`,
    detail: `${Array.from(discoveredItems.values()).reduce((sum, arr) => sum + arr.length, 0)} matching dishes found`
  });

  // Build restaurant menu bundles across ALL balanced selectedIds (no premature 8-store cutoff!)
  const bundles: RestaurantMenuBundle[] = [];
  let totalCouponsEvaluated = 0;

  for (const restaurantId of selectedIds) {
    const enriched = enrichedMenus.get(restaurantId);
    const fallbackItems = discoveredItems.get(restaurantId) ?? [];
    // Merge enriched menu items with any search_menu discoveries so nothing is lost
    const mergedMenu = [...(enriched?.items ?? [])];
    for (const fi of fallbackItems) {
      if (!mergedMenu.some((m) => m.menuItemId === fi.menuItemId)) {
        mergedMenu.push(fi);
      }
    }

    const restaurant: RestaurantSummary = enriched?.restaurant ??
      restaurantMap.get(restaurantId) ?? {
        id: restaurantId,
        name: fallbackItems[0]?.restaurantName ?? restaurantId,
        availabilityStatus: "OPEN",
        cuisines: ["Food"],
        locality: effectiveContext.label,
        distanceKm: 2.0,
        etaMins: 30,
        rating: 4.1,
        ratingCount: 150
      };

    const coupons = enriched?.coupons ?? restaurant.coupons ?? [];
    totalCouponsEvaluated += coupons.length;
    bundles.push({ restaurant, menu: mergedMenu, coupons });
  }

  const multiOutput = generateMultiCartOptions({
    bundles,
    intents: intent.items,
    dietary: intent.dietary,
    budgetCap: intent.budgetCapInr,
    userContext: effectiveContext,
    platformFee: config.defaultPlatformFee,
    ecoSaverDiscountAmount: config.defaultEcoSaverDiscount,
    priceLockExpiresAt,
    maxResults: 12
  });

  const rankedResults: RankedCartResult[] = [...multiOutput.results];
  const nearMisses: RankedCartResult[] = [...multiOutput.nearMisses];

  params.onStep?.({
    step: "PAIRING_CARTS",
    label: `Evaluated ${multiOutput.totalCartPairsEvaluated} single & split cart combinations`,
    detail: `1-store + 2-store splits across ${bundles.length} restaurants`
  });

  // Stage 2: Optional Auto-Verify Top N in LIVE_MCP mode
  if (
    effectiveContext.mode === "LIVE_MCP" &&
    effectiveContext.autoVerifyTopN > 0 &&
    effectiveContext.addressId &&
    rankedResults.length > 0
  ) {
    const probes = rankedResults.slice(0, effectiveContext.autoVerifyTopN);
    for (const candidate of probes) {
      try {
        for (const leg of candidate.legs) {
          const verified = await provider.probeLiveCart({
            sessionId: params.sessionId ?? "default_session",
            addressId: effectiveContext.addressId,
            restaurantId: leg.restaurantId,
            restaurantName: leg.restaurantName,
            cartItems: leg.items,
            paymentMode: effectiveContext.paymentMode,
            preferredCouponCode: leg.appliedCoupon?.code,
            studentRewardsVerified: effectiveContext.studentRewardsVerified,
            ecoSaverEnabled: effectiveContext.ecoSaverEnabled,
            swiggyOneActive: effectiveContext.swiggyOneActive,
            distanceKm: leg.distanceKm,
            packagingFee: leg.bill.packagingFee,
            deliveryFeeBase: leg.bill.deliveryFeeBase
          });
          leg.bill = verified.authoritativeBill;
          leg.appliedCoupon = verified.appliedCoupon;
          leg.pricingStatus = "LIVE_CART_VERIFIED";
          leg.exceedsSafetyCap = leg.bill.netPayable > 1000;
        }
        if (candidate.legs.length === 1) {
          candidate.bill = candidate.legs[0].bill;
          candidate.appliedCoupon = candidate.legs[0].appliedCoupon;
        } else {
          const totalNet = round2(candidate.legs.reduce((s, l) => s + l.bill.netPayable, 0));
          const totalGross = round2(candidate.legs.reduce((s, l) => s + l.bill.grossWithoutDiscounts, 0));
          candidate.bill = {
            ...candidate.bill,
            netPayable: totalNet,
            grossWithoutDiscounts: totalGross,
            effectiveSavings: round2(Math.max(0, totalGross - totalNet))
          };
        }
        candidate.pricingStatus = "LIVE_CART_VERIFIED";
        candidate.score = scoreMultiLegCart({
          legs: candidate.legs,
          bill: candidate.bill,
          budgetCap: intent.budgetCapInr
        });
      } catch {
        // Keep estimated quote if live verification fails
      }
    }

    const stillValid = rankedResults.filter((c) => c.bill.netPayable <= intent.budgetCapInr);
    const demoted = rankedResults.filter((c) => c.bill.netPayable > intent.budgetCapInr);
    rankedResults.splice(0, rankedResults.length, ...stillValid);
    for (const d of demoted) {
      d.rescueHint = `Live cart total ₹${d.bill.netPayable.toFixed(2)} exceeded ₹${intent.budgetCapInr} cap`;
      nearMisses.push(d);
    }
    rankedResults.sort((a, b) => a.bill.netPayable - b.bill.netPayable);
    rankedResults.forEach((r, idx) => {
      r.rank = idx + 1;
    });
  }

  const bestSmartPick =
    rankedResults.find((r) => r.cartCandidateId === multiOutput.bestSmartPickCartId) ??
    [...rankedResults].sort((a, b) => b.score.compositeScore - a.score.compositeScore)[0] ??
    null;

  params.onStep?.({
    step: "OPTIMIZING_COUPONS",
    label: `Tested ${Math.max(totalCouponsEvaluated, 1)} coupon rules & delivery waivers`,
    detail: `Found ${rankedResults.length} verified option${rankedResults.length === 1 ? "" : "s"} under ₹${intent.budgetCapInr} (Cheap → Max)`
  });

  // Stage 3: Dineout Comparison
  const dineoutEval = evaluateDineoutAlternatives({
    venues: dineoutVenues,
    intents: intent.items,
    dietary: intent.dietary,
    budgetCap: intent.budgetCapInr,
    userContext: effectiveContext,
    bestDelivery: bestSmartPick
  });

  const finalDineoutSkipped = dineoutEval.skippedReason ?? liveDineoutNote;

  params.onStep?.({
    step: "CHECKING_DINEOUT",
    label: dineoutEval.card
      ? `Found Dineout walk-in at ${dineoutEval.card.restaurantName} (₹${dineoutEval.card.estimatedNetPayable.toFixed(2)})`
      : "Evaluated nearby Dineout walk-in venues",
    detail:
      finalDineoutSkipped ??
      (dineoutEval.card ? `${dineoutEval.card.walkTimeMins} min walk` : "No walk-in beat delivery under budget")
  });

  // Identify which dish intent(s) had 0 matching items across all open bundles
  const unmatchedIntentLabels = intent.items
    .filter((dishIntent) => {
      const hasAnyMatch = bundles.some((b) =>
        b.menu.some(
          (m) =>
            isItemAllowedForIntent(m, dishIntent, intent.dietary) &&
            matchScoreForIntent(m, dishIntent) >= 60
        )
      );
      return !hasAnyMatch;
    })
    .map((d) => d.label);

  const totalDurationMs = Math.max(1, Math.round(performance.now() - pipelineStart));

  // Only suggest a budget bump if combinations were evaluated and rejected for exceeding budget!
  const hasOverBudgetOptions =
    multiOutput.rejectedOverBudgetCount > 0 || nearMisses.length > 0;
  const suggestedBudgetBumpInr =
    rankedResults.length === 0 && hasOverBudgetOptions
      ? nearMisses[0]
        ? Math.ceil(nearMisses[0].bill.netPayable / 10) * 10
        : round2(intent.budgetCapInr + 80)
      : undefined;

  const singleStoreCount = rankedResults.filter((r) => !r.isSplitCart).length;
  const multiStoreCount = rankedResults.filter((r) => r.isSplitCart).length;

  params.onStep?.({
    step: "RANKING_COMPLETE",
    label: "Cheap → Max ladder & TruePrice Best Pick ready",
    detail: `${singleStoreCount} single-store + ${multiStoreCount} split options in ${totalDurationMs}ms`,
    durationMs: totalDurationMs
  });

  return {
    requestId,
    computedAt,
    priceLockExpiresAt,
    intent,
    results: rankedResults,
    nearMisses,
    dineoutComparison: dineoutEval.card,
    dineoutSkippedReason: finalDineoutSkipped,
    mcpTrace: trace.getEvents(),
    meta: {
      totalRestaurantsScanned: bundles.length,
      totalCartPairsEvaluated: multiOutput.totalCartPairsEvaluated,
      rejectedOverBudgetCount: multiOutput.rejectedOverBudgetCount,
      totalDurationMs,
      mode: effectiveContext.mode,
      suggestedBudgetBumpInr,
      bestSmartPickCartId: bestSmartPick?.cartCandidateId,
      singleStoreCount,
      multiStoreCount,
      unmatchedIntentLabels
    }
  };
}
