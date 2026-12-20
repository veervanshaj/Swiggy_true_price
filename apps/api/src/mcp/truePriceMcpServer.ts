import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  calculateDeliveryBill,
  computeBayesianRating,
  evaluateDineoutAlternatives,
  generateMultiCartOptions,
  optimizeCoupons,
  parseBudgetIntentDeterministically,
  round2,
  scoreCandidateCart,
  type CouponDefinition,
  type DietaryFilter,
  type DineoutVenueSummary,
  type DishIntent,
  type MenuItemSummary,
  type RankedCartResult,
  type RestaurantMenuBundle,
  type StoreCountFilter,
  type UserContext
} from "@swiggy-trueprice/shared";
import { config } from "../config.js";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

const CouponInputSchema = z.object({
  code: z.string().min(1),
  title: z.string().default(""),
  type: z.enum(["FLAT", "PERCENT"]).default("FLAT"),
  flatAmount: z.number().nonnegative().optional(),
  percent: z.number().min(0).max(100).optional(),
  maxDiscountCap: z.number().nonnegative().optional(),
  minOrderValue: z.number().nonnegative().default(0),
  applicable: z.boolean().default(true),
  source: z.enum(["RESTAURANT", "STUDENT_REWARDS", "PAYMENT_PROMO"]).default("RESTAURANT"),
  paymentConstraint: z.enum(["ANY", "UPI_ONLY", "COD_ALLOWED"]).default("ANY"),
  stackable: z.boolean().optional()
});

const DishIntentInputSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().min(1),
  keywords: z.array(z.string().min(1)).optional(),
  quantity: z.number().int().min(1).max(10).default(1),
  role: z.enum(["main", "side", "beverage", "dessert", "any"]).default("any"),
  requiresNonVeg: z.boolean().optional()
});

const BundleInputSchema = z.object({
  restaurant: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    availabilityStatus: z.enum(["OPEN", "CLOSED"]).default("OPEN"),
    cuisines: z.array(z.string()).default([]),
    locality: z.string().default(""),
    distanceKm: z.number().nonnegative().default(2.0),
    etaMins: z.number().nonnegative().default(30),
    rating: z.number().min(0).max(5).default(4.0),
    ratingCount: z.number().int().nonnegative().default(100),
    packagingFee: z.number().nonnegative().optional(),
    deliveryFeeBase: z.number().nonnegative().optional(),
    is99StoreMatch: z.boolean().optional()
  }),
  menu: z
    .array(
      z.object({
        menuItemId: z.string().min(1),
        name: z.string().min(1),
        price: z.number().nonnegative(),
        isVeg: z.boolean().default(true),
        inStock: z.number().int().default(1),
        itemRating: z.number().min(0).max(5).optional(),
        isComboSku: z.boolean().optional(),
        tags: z.array(z.string()).default([]),
        hasVariants: z.boolean().optional(),
        hasAddons: z.boolean().optional(),
        priceModel: z.enum(["additive", "combination"]).optional(),
        variations: z
          .array(
            z.object({
              variationId: z.string().min(1),
              groupId: z.string().optional(),
              label: z.string().min(1),
              price: z.number().nonnegative(),
              isDefault: z.boolean().optional(),
              inStock: z.number().int().optional()
            })
          )
          .optional()
      })
    )
    .default([]),
  coupons: z.array(CouponInputSchema).default([])
});

const DineoutVenueInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  locality: z.string().default(""),
  area: z.string().optional(),
  distanceKm: z.number().nonnegative().default(1.0),
  walkTimeMins: z.number().nonnegative().default(12),
  rating: z.number().min(0).max(5).default(4.0),
  ratingCount: z.number().int().nonnegative().default(100),
  cuisines: z.array(z.string()).default([]),
  costForTwo: z.string().default(""),
  offerTitle: z.string().default(""),
  discountPercent: z.number().min(0).max(100).optional(),
  availableDeals: z.array(z.string()).optional(),
  menuItems: z
    .array(
      z.object({
        name: z.string().min(1),
        price: z.number().nonnegative(),
        isVeg: z.boolean().default(true),
        tags: z.array(z.string()).optional()
      })
    )
    .default([]),
  slots: z
    .array(
      z.object({
        slotId: z.string().min(1),
        itemId: z.string().min(1),
        displayTime: z.string().min(1),
        reservationTime: z.string().min(1),
        isFree: z.boolean().default(true),
        availableInventory: z.number().int().nonnegative().default(1),
        dealTitle: z.string().optional(),
        discountPercentage: z.number().optional()
      })
    )
    .default([])
});

function ok(structuredContent: Record<string, unknown>, text: string) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent
  };
}

function fail(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
    structuredContent: { ok: false, error: message }
  };
}

function toCouponDef(c: z.infer<typeof CouponInputSchema>): CouponDefinition {
  return {
    code: c.code,
    title: c.title || c.code,
    type: c.type,
    flatAmount: c.flatAmount,
    percent: c.percent,
    maxDiscountCap: c.maxDiscountCap,
    minOrderValue: c.minOrderValue,
    applicable: c.applicable,
    source: c.source,
    paymentConstraint: c.paymentConstraint,
    stackable: c.stackable
  };
}

function buildUserContext(opts: {
  latitude?: number;
  longitude?: number;
  swiggyOneActive?: boolean;
  ecoSaverEnabled?: boolean;
  paymentMode?: "UPI" | "COD";
  studentRewardsVerified?: boolean;
  weatherCondition?: "CLEAR" | "RAINY" | "LATE_NIGHT";
  fulfillmentPreference?: "BOTH" | "DELIVERY" | "DINEOUT";
}): UserContext {
  return {
    campusId: "external-mcp",
    label: "MCP Client Location",
    latitude: opts.latitude ?? 30.5161,
    longitude: opts.longitude ?? 76.6598,
    studentRewardsVerified: opts.studentRewardsVerified ?? true,
    swiggyOneActive: opts.swiggyOneActive ?? false,
    ecoSaverEnabled: opts.ecoSaverEnabled ?? true,
    paymentMode: opts.paymentMode ?? "UPI",
    weatherCondition: opts.weatherCondition ?? "CLEAR",
    mode: "LIVE_MCP",
    autoVerifyTopN: 0,
    fulfillmentPreference: opts.fulfillmentPreference ?? "BOTH"
  };
}

function normalizeIntents(
  rawIntents?: Array<z.infer<typeof DishIntentInputSchema>>
): DishIntent[] {
  if (!rawIntents) return [];
  return rawIntents.map((item, idx) => {
    const label = item.label.trim().toLowerCase();
    const keywords =
      item.keywords && item.keywords.length > 0
        ? item.keywords
        : Array.from(new Set([label, ...label.split(/\s+/).filter((t) => t.length >= 3)]));
    return {
      id: item.id ?? `intent_${idx + 1}`,
      label,
      keywords,
      quantity: item.quantity,
      role: item.role,
      requiresNonVeg: item.requiresNonVeg
    };
  });
}

function formatLadderMarkdown(params: {
  results: RankedCartResult[];
  nearMisses: RankedCartResult[];
  budgetCapInr: number;
  bestSmartPickCartId?: string;
  suggestedBudgetBumpInr?: number;
  sortMode: string;
}): string {
  const { results, nearMisses, budgetCapInr, bestSmartPickCartId, suggestedBudgetBumpInr, sortMode } =
    params;

  if (results.length === 0) {
    const lines = [`No verified cart combination fits under ₹${budgetCapInr}.`];
    if (nearMisses.length > 0) {
      lines.push("", "Closest near-misses:");
      for (const nm of nearMisses) {
        const gap = round2(nm.bill.netPayable - budgetCapInr);
        lines.push(
          `- ${nm.restaurantName}: ₹${nm.bill.netPayable.toFixed(2)} (+₹${gap.toFixed(2)})${nm.rescueHint ? ` — ${nm.rescueHint}` : ""}`
        );
      }
    }
    if (suggestedBudgetBumpInr) {
      lines.push("", `Suggested budget bump: ₹${suggestedBudgetBumpInr}`);
    }
    return lines.join("\n");
  }

  const lines: string[] = [
    `Found ${results.length} all-in option(s) under ₹${budgetCapInr} (sorted: ${sortMode}):`
  ];

  const bestPick = results.find((r) => r.cartCandidateId === bestSmartPickCartId);
  if (bestPick) {
    lines.push(
      `Best Pick: ${bestPick.restaurantName} — ₹${bestPick.bill.netPayable.toFixed(2)} | ${bestPick.restaurantRating.toFixed(1)}★ | Score ${bestPick.score.compositeScore}/100`
    );
  }
  lines.push("");

  for (const r of results) {
    const tag = r.isSplitCart ? `${r.legs.length}-Store Split` : "1-Store";
    const bestMarker = r.cartCandidateId === bestSmartPickCartId ? " [BEST PICK]" : "";
    const capFlags = r.legs.some((l) => l.exceedsSafetyCap) ? " [SAFETY CAP > ₹1,000]" : "";
    lines.push(
      `#${r.rank} ${r.restaurantName} (${tag}) — ₹${r.bill.netPayable.toFixed(2)} all-in | ${r.restaurantRating.toFixed(1)}★ | ${r.etaMins}m | Score ${r.score.compositeScore}/100${bestMarker}${capFlags}`
    );
    for (const leg of r.legs) {
      const itemsText = leg.items.map((i) => `${i.quantity}x ${i.name}`).join(" + ");
      const couponText = leg.appliedCoupon
        ? ` | Coupon ${leg.appliedCoupon.code} (-₹${leg.appliedCoupon.discountAmount.toFixed(2)})`
        : "";
      lines.push(
        `   - Leg ${leg.legIndex + 1}/${r.legs.length} ${leg.restaurantName}: ${itemsText} = ₹${leg.bill.netPayable.toFixed(2)}${couponText}`
      );
    }
  }

  if (nearMisses.length > 0) {
    lines.push("", "Near-miss rescues slightly over budget:");
    for (const nm of nearMisses) {
      lines.push(
        `- ${nm.restaurantName}: ₹${nm.bill.netPayable.toFixed(2)}${nm.rescueHint ? ` — ${nm.rescueHint}` : ""}`
      );
    }
  }

  lines.push(
    "",
    "Reminder: Totals are Stage-1 TruePrice estimates (TRUEPRICE_ESTIMATED). Always verify live cart totals per leg and obtain explicit user confirmation before any place_food_order call (zero retries)."
  );

  return lines.join("\n");
}

export const BUILDERS_CLUB_SAFETY_CAP_INR = 1000;

/**
 * Pure, stateless, zero-login MCP server exposing the Swiggy TruePrice calculation,
 * coupon optimization, multi-store split-cart pairing, Bayesian ranking, Dineout
 * comparison, and ₹1,000 safety-cap guard tools.
 *
 * Users pair this alongside Swiggy's official MCP inside already-whitelisted hosts
 * (Claude, ChatGPT, VS Code). No Swiggy OAuth tokens or cookies touch this server.
 */
export function createTruePriceMcpServer(): McpServer {
  const server = new McpServer({
    name: "swiggy-trueprice-engine",
    version: "1.0.0"
  });

  server.registerTool(
    "parse_budget_intent",
    {
      title: "Parse Food Budget Intent",
      description:
        "Deterministically parse a natural-language food request (e.g. 'roll and pizza under ₹250' or '2 veg burgers & fries under 200') into structured dish intents, quantities, all-in budget cap (INR), dietary filter, and fulfillment preference. Zero latency, no login needed.",
      inputSchema: {
        query: z.string().min(1).describe("Natural-language request including dishes and optional budget cap.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async ({ query }) => {
      const intent = parseBudgetIntentDeterministically(query);
      const summary = [
        `Parsed budget cap: ₹${intent.budgetCapInr} | Dietary: ${intent.dietary} | Fulfillment: ${intent.fulfillmentPreference}`,
        `Items: ${intent.items.map((i) => `${i.quantity}x ${i.label}`).join(", ")}`
      ].join("\n");
      return ok({ intent }, summary);
    }
  );

  server.registerTool(
    "calculate_trueprice_bill",
    {
      title: "Calculate Exact All-In Delivery Bill",
      description:
        "Compute the exact all-in payable delivery total including packaging, delivery fee, Eco Saver discount, Swiggy One free delivery (₹149+ MOV), platform fee, best eligible coupon (respecting MOV, UPI-only, and student rewards), 5% food+packaging GST, and 18% platform+delivery GST. Flags the ₹1,000 Builders Club safety cap.",
      inputSchema: {
        itemSubtotal: z.number().nonnegative().describe("Sum of item prices before discounts (INR)."),
        packagingFee: z.number().nonnegative().optional(),
        deliveryFeeBase: z.number().nonnegative().optional(),
        distanceKm: z.number().nonnegative().optional(),
        ecoSaverEnabled: z.boolean().default(true),
        swiggyOneActive: z.boolean().default(false),
        swiggyOneMinOrder: z.number().positive().default(149),
        ecoSaverDiscountAmount: z.number().nonnegative().optional(),
        platformFee: z.number().nonnegative().optional(),
        paymentMode: z.enum(["UPI", "COD"]).default("UPI"),
        studentRewardsVerified: z.boolean().default(true),
        coupons: z.array(CouponInputSchema).default([]),
        couponDiscountOverride: z.number().nonnegative().optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (input) => {
      const couponOpt = optimizeCoupons({
        itemSubtotal: input.itemSubtotal,
        coupons: input.coupons.map(toCouponDef),
        studentRewardsVerified: input.studentRewardsVerified,
        paymentMode: input.paymentMode
      });
      const couponDiscount =
        input.couponDiscountOverride ?? couponOpt.bestCoupon?.discountAmount ?? 0;
      const bill = calculateDeliveryBill({
        itemSubtotal: input.itemSubtotal,
        packagingFee: input.packagingFee,
        deliveryFeeBase: input.deliveryFeeBase,
        distanceKm: input.distanceKm,
        ecoSaverEnabled: input.ecoSaverEnabled,
        swiggyOneActive: input.swiggyOneActive,
        swiggyOneMinOrder: input.swiggyOneMinOrder,
        ecoSaverDiscountAmount: input.ecoSaverDiscountAmount ?? config.defaultEcoSaverDiscount,
        platformFee: input.platformFee ?? config.defaultPlatformFee,
        couponDiscount
      });
      const exceedsSafetyCap = bill.netPayable > BUILDERS_CLUB_SAFETY_CAP_INR;
      const summary = [
        `Net Payable (All-In): ₹${bill.netPayable.toFixed(2)} (saved ₹${bill.effectiveSavings.toFixed(2)}, ${bill.savingsPercent}%)`,
        `Subtotal ₹${bill.itemSubtotal.toFixed(2)} + Pack ₹${bill.packagingFee.toFixed(2)} + Del ₹${bill.netDeliveryFee.toFixed(2)} + Plat ₹${bill.platformFee.toFixed(2)} + GST ₹${bill.totalTaxes.toFixed(2)} - Coupon ₹${bill.couponDiscount.toFixed(2)}`,
        couponOpt.bestCoupon ? `Best Coupon: ${couponOpt.bestCoupon.code} (-₹${couponOpt.bestCoupon.discountAmount.toFixed(2)})` : "Best Coupon: None",
        ...(couponOpt.nearThresholdHint ? [`Hint: ${couponOpt.nearThresholdHint}`] : []),
        ...(exceedsSafetyCap ? [`WARNING: Exceeds ₹${BUILDERS_CLUB_SAFETY_CAP_INR} Builders Club safety cap.`] : [])
      ].join("\n");

      return ok(
        {
          bill,
          bestCoupon: couponOpt.bestCoupon,
          eligibleCouponsCount: couponOpt.eligibleCount,
          evaluatedCouponsCount: couponOpt.evaluatedCount,
          nearThresholdHint: couponOpt.nearThresholdHint ?? null,
          exceedsSafetyCap,
          pricingStatus: "TRUEPRICE_ESTIMATED"
        },
        summary
      );
    }
  );

  server.registerTool(
    "rank_trueprice_options",
    {
      title: "Rank 1-Store & Split-Cart Options Under Budget",
      description:
        "Main TruePrice planner. Pass real restaurant, menu, and coupon bundles fetched from Swiggy's official MCP plus a natural-language query (or explicit intents + budgetCapInr). Evaluates 1-store pairings AND bounded 2–3 store split carts (CartLeg[]) with per-leg GST, fees, coupons, Swiggy One ₹149 MOV, and ₹1,000 safety cap. Returns a diverse Cheap → Max ladder, Best Quality Pick (Bayesian rating + budget fit + savings), and Swiggy One near-miss rescues. Never invents dishes or prices.",
      inputSchema: {
        bundles: z
          .array(BundleInputSchema)
          .min(1)
          .max(40)
          .describe("Real restaurants with their menu items and coupons (from Swiggy MCP)."),
        query: z.string().optional().describe("Natural-language prompt, e.g. 'roll and pizza under ₹250'."),
        intents: z.array(DishIntentInputSchema).optional().describe("Optional explicit dish intents overriding query parsing."),
        budgetCapInr: z.number().min(20).max(5000).optional().describe("Optional explicit all-in budget cap in INR."),
        dietary: z.enum(["VEG", "NON_VEG", "ANY"]).optional(),
        swiggyOneActive: z.boolean().default(false),
        ecoSaverEnabled: z.boolean().default(true),
        paymentMode: z.enum(["UPI", "COD"]).default("UPI"),
        studentRewardsVerified: z.boolean().default(true),
        platformFee: z.number().nonnegative().optional(),
        ecoSaverDiscountAmount: z.number().nonnegative().optional(),
        sortMode: z.enum(["CHEAP_TO_MAX", "SMART_RANK", "MAX_NEAR_CAP"]).default("CHEAP_TO_MAX"),
        storeFilter: z.enum(["ALL", "SINGLE_STORE", "MULTI_STORE"]).default("ALL"),
        maxResults: z.number().int().min(1).max(20).default(12)
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (input) => {
      if (!input.query && (!input.intents || input.intents.length === 0)) {
        return fail("Provide either 'query' or at least one item in 'intents'.");
      }

      const parsed = input.query ? parseBudgetIntentDeterministically(input.query) : null;
      const intents: DishIntent[] =
        input.intents && input.intents.length > 0 ? normalizeIntents(input.intents) : (parsed?.items ?? []);
      const budgetCapInr = input.budgetCapInr ?? parsed?.budgetCapInr ?? 200;
      const dietary: DietaryFilter = input.dietary ?? parsed?.dietary ?? "ANY";

      if (intents.length === 0) {
        return fail("Could not extract any dish intents from input.");
      }

      const bundles: RestaurantMenuBundle[] = input.bundles.map((b) => {
        const coupons = b.coupons.map(toCouponDef);
        const menu: MenuItemSummary[] = b.menu.map((m) => ({
          menuItemId: m.menuItemId,
          restaurantId: b.restaurant.id,
          restaurantName: b.restaurant.name,
          name: m.name,
          price: m.price,
          isVeg: m.isVeg,
          inStock: m.inStock,
          itemRating: m.itemRating,
          isComboSku: m.isComboSku,
          tags: m.tags,
          hasVariants: m.hasVariants,
          hasAddons: m.hasAddons,
          priceModel: m.priceModel,
          variations: m.variations
        }));
        return {
          restaurant: { ...b.restaurant, coupons },
          menu,
          coupons
        };
      });

      const userContext = buildUserContext({
        swiggyOneActive: input.swiggyOneActive,
        ecoSaverEnabled: input.ecoSaverEnabled,
        paymentMode: input.paymentMode,
        studentRewardsVerified: input.studentRewardsVerified
      });

      const priceLockExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const output = generateMultiCartOptions({
        bundles,
        intents,
        dietary,
        budgetCap: budgetCapInr,
        userContext,
        platformFee: input.platformFee ?? config.defaultPlatformFee,
        ecoSaverDiscountAmount: input.ecoSaverDiscountAmount ?? config.defaultEcoSaverDiscount,
        priceLockExpiresAt,
        maxResults: input.maxResults
      });

      const storeFilter: StoreCountFilter = input.storeFilter;
      let filtered = output.results.filter((r) => {
        if (storeFilter === "SINGLE_STORE") return !r.isSplitCart;
        if (storeFilter === "MULTI_STORE") return r.isSplitCart;
        return true;
      });

      if (input.sortMode === "SMART_RANK") {
        filtered = [...filtered].sort(
          (a, b) =>
            b.score.compositeScore - a.score.compositeScore || a.bill.netPayable - b.bill.netPayable
        );
      } else if (input.sortMode === "MAX_NEAR_CAP") {
        filtered = [...filtered].sort(
          (a, b) =>
            b.bill.netPayable - a.bill.netPayable || b.score.compositeScore - a.score.compositeScore
        );
      } else {
        filtered = [...filtered].sort(
          (a, b) =>
            a.bill.netPayable - b.bill.netPayable ||
            Number(a.isSplitCart) - Number(b.isSplitCart) ||
            b.score.compositeScore - a.score.compositeScore
        );
      }

      filtered = filtered.map((r, i) => ({ ...r, rank: i + 1 }));
      const bestSmartPickCartId =
        filtered.length > 0
          ? [...filtered].sort((a, b) => b.score.compositeScore - a.score.compositeScore)[0]
              .cartCandidateId
          : undefined;

      const singleStoreCount = output.results.filter((r) => !r.isSplitCart).length;
      const multiStoreCount = output.results.filter((r) => r.isSplitCart).length;
      const suggestedBudgetBumpInr =
        filtered.length === 0
          ? output.nearMisses[0]
            ? Math.ceil(output.nearMisses[0].bill.netPayable / 10) * 10
            : Math.ceil((budgetCapInr + 80) / 10) * 10
          : undefined;

      const markdown = formatLadderMarkdown({
        results: filtered,
        nearMisses: output.nearMisses,
        budgetCapInr,
        bestSmartPickCartId,
        suggestedBudgetBumpInr,
        sortMode: input.sortMode
      });

      return ok(
        {
          intent: {
            rawQuery: input.query ?? intents.map((i) => `${i.quantity}x ${i.label}`).join(" + "),
            items: intents,
            budgetCapInr,
            dietary
          },
          results: filtered,
          nearMisses: output.nearMisses,
          meta: {
            totalRestaurantsScanned: bundles.length,
            totalCartPairsEvaluated: output.totalCartPairsEvaluated,
            rejectedOverBudgetCount: output.rejectedOverBudgetCount,
            singleStoreCount,
            multiStoreCount,
            bestSmartPickCartId: bestSmartPickCartId ?? null,
            suggestedBudgetBumpInr: suggestedBudgetBumpInr ?? null,
            sortMode: input.sortMode,
            storeFilter: input.storeFilter,
            priceLockExpiresAt,
            pricingStatus: "TRUEPRICE_ESTIMATED"
          }
        },
        markdown
      );
    }
  );

  server.registerTool(
    "score_cart_option",
    {
      title: "Score Cart Option (Bayesian Quality + Fit + Savings)",
      description:
        "Compute the TruePrice Smart Quality Rank breakdown: Bayesian rating (C=4.0, m=100), Quality (50%), Budget Utilization (30%), and Discount Efficiency (20%).",
      inputSchema: {
        restaurantRating: z.number().min(0).max(5),
        ratingCount: z.number().int().nonnegative(),
        etaMins: z.number().nonnegative().default(30),
        itemRatings: z.array(z.number().min(0).max(5)).default([]),
        itemSubtotal: z.number().nonnegative(),
        netPayable: z.number().nonnegative(),
        grossWithoutDiscounts: z.number().positive(),
        budgetCapInr: z.number().positive(),
        appliedCouponCode: z.string().nullable().optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (input) => {
      const effectiveSavings = round2(Math.max(0, input.grossWithoutDiscounts - input.netPayable));
      const syntheticBill = {
        itemSubtotal: input.itemSubtotal,
        packagingFee: 0,
        deliveryFeeBase: 0,
        ecoSaverDiscount: 0,
        swiggyOneWaiver: 0,
        netDeliveryFee: 0,
        platformFee: 0,
        couponDiscount: 0,
        studentExtraDiscount: 0,
        foodGst: 0,
        platformGst: 0,
        deliveryGst: 0,
        totalTaxes: 0,
        grossWithoutDiscounts: input.grossWithoutDiscounts,
        netPayable: input.netPayable,
        effectiveSavings,
        savingsPercent: round2((effectiveSavings / input.grossWithoutDiscounts) * 100)
      };
      const items = input.itemRatings.map((r, i) => ({
        menuItemId: `score_item_${i}`,
        name: `Item ${i + 1}`,
        quantity: 1,
        unitPrice: 0,
        isVeg: true,
        itemRating: r,
        matchedIntentIds: [],
        isComboSku: false
      }));
      const score = scoreCandidateCart({
        restaurantRating: input.restaurantRating,
        ratingCount: input.ratingCount,
        etaMins: input.etaMins,
        items,
        bill: syntheticBill,
        budgetCap: input.budgetCapInr,
        appliedCouponCode: input.appliedCouponCode
      });
      const bayesianRating = computeBayesianRating(input.restaurantRating, input.ratingCount);
      return ok(
        { bayesianRating, score },
        `Composite Score: ${score.compositeScore}/100 (Bayesian ${bayesianRating}★ | Quality ${score.qualityScore} | Budget Fit ${score.budgetUtilizationScore} | Savings ${score.discountEfficiencyScore})`
      );
    }
  );

  server.registerTool(
    "compare_dineout_alternatives",
    {
      title: "Compare Walk-In Dineout Alternatives",
      description:
        "Evaluate nearby Swiggy Dineout walk-in venues against the best delivery cart. Uses exact dish pricing when menuItems & free slots are supplied (DISH_MATCH), or returns an honest offer-only card (LIVE_OFFER_ESTIMATE) without inventing prices or fake discounts. Automatically hides walk-in options during RAINY or LATE_NIGHT weather.",
      inputSchema: {
        venues: z.array(DineoutVenueInputSchema).min(1).max(30),
        query: z.string().optional(),
        intents: z.array(DishIntentInputSchema).optional(),
        budgetCapInr: z.number().min(20).max(5000).optional(),
        dietary: z.enum(["VEG", "NON_VEG", "ANY"]).optional(),
        latitude: z.number().min(-90).max(90).default(30.5161),
        longitude: z.number().min(-180).max(180).default(76.6598),
        weatherCondition: z.enum(["CLEAR", "RAINY", "LATE_NIGHT"]).default("CLEAR"),
        fulfillmentPreference: z.enum(["BOTH", "DELIVERY", "DINEOUT"]).default("BOTH"),
        bestDeliveryNetPayable: z.number().nonnegative().optional(),
        bestDeliveryRating: z.number().min(0).max(5).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (input) => {
      const parsed = input.query ? parseBudgetIntentDeterministically(input.query) : null;
      const intents =
        input.intents && input.intents.length > 0 ? normalizeIntents(input.intents) : (parsed?.items ?? []);
      const budgetCap = input.budgetCapInr ?? parsed?.budgetCapInr ?? 200;
      const dietary: DietaryFilter = input.dietary ?? parsed?.dietary ?? "ANY";

      const userContext = buildUserContext({
        latitude: input.latitude,
        longitude: input.longitude,
        weatherCondition: input.weatherCondition,
        fulfillmentPreference: input.fulfillmentPreference
      });

      const bestDelivery =
        input.bestDeliveryNetPayable !== undefined
          ? ({
              bill: { netPayable: input.bestDeliveryNetPayable },
              restaurantRating: input.bestDeliveryRating ?? 4.0
            } as unknown as RankedCartResult)
          : null;

      const evaluation = evaluateDineoutAlternatives({
        venues: input.venues as DineoutVenueSummary[],
        intents,
        dietary,
        budgetCap,
        userContext,
        bestDelivery
      });

      if (!evaluation.card) {
        return ok(
          { dineoutComparison: null, skippedReason: evaluation.skippedReason ?? "No qualifying walk-in venue within 1.5 km." },
          evaluation.skippedReason ?? "No qualifying Dineout walk-in alternative found within 1.5 km."
        );
      }

      const c = evaluation.card;
      const summary =
        c.comparisonMode === "DISH_MATCH"
          ? `Dineout Walk-In: ${c.restaurantName} (${c.rating.toFixed(1)}★, ${c.walkTimeMins}m walk) — ₹${c.estimatedNetPayable.toFixed(2)} est. (${c.dineoutOfferTitle})`
          : `Dineout Offer (Live Estimate): ${c.restaurantName} (${c.rating.toFixed(1)}★, ${c.walkTimeMins}m walk) — ${c.dineoutOfferTitle} (menu prices not provided; no discount invented)`;

      return ok({ dineoutComparison: c, skippedReason: null }, summary);
    }
  );

  server.registerTool(
    "check_order_safety_cap",
    {
      title: "Check Builders Club ₹1,000 Per-Leg Safety Cap",
      description:
        "Validate one or more cart leg totals strictly per leg against the ₹1,000 Builders Club safety cap before attempting sequential checkout. Always requires explicit human confirmation per leg and zero retries on place_food_order.",
      inputSchema: {
        legs: z
          .array(
            z.object({
              legIndex: z.number().int().min(0).optional(),
              restaurantName: z.string().min(1),
              netPayable: z.number().nonnegative()
            })
          )
          .min(1)
          .max(3),
        budgetCapInr: z.number().positive().optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async ({ legs, budgetCapInr }) => {
      const checked = legs.map((leg, i) => {
        const exceedsSafetyCap = leg.netPayable > BUILDERS_CLUB_SAFETY_CAP_INR;
        return {
          legIndex: leg.legIndex ?? i,
          restaurantName: leg.restaurantName,
          netPayable: round2(leg.netPayable),
          exceedsSafetyCap,
          allowedToProceed: !exceedsSafetyCap
        };
      });
      const combinedTotal = round2(checked.reduce((s, l) => s + l.netPayable, 0));
      const allLegsWithinSafetyCap = checked.every((l) => l.allowedToProceed);
      const exceedsBudgetCap = budgetCapInr !== undefined ? combinedTotal > budgetCapInr : false;

      const lines = checked.map(
        (l) =>
          `- Leg ${l.legIndex + 1} (${l.restaurantName}): ₹${l.netPayable.toFixed(2)} — ${l.exceedsSafetyCap ? "BLOCKED (> ₹1,000 cap)" : "OK (<= ₹1,000)"}`
      );
      lines.push(
        `Combined total: ₹${combinedTotal.toFixed(2)}${budgetCapInr !== undefined ? ` vs budget ₹${budgetCapInr}` : ""}`,
        "Policy: Verify each leg sequentially with get_food_cart, show any live price delta, obtain explicit user confirmation per leg, and NEVER retry place_food_order."
      );

      return ok(
        {
          safetyCapPerLegInr: BUILDERS_CLUB_SAFETY_CAP_INR,
          legs: checked,
          combinedTotal,
          allLegsWithinSafetyCap,
          exceedsBudgetCap,
          requiresHumanConfirmationPerLeg: true,
          retriesAllowedOnPlaceOrder: 0
        },
        lines.join("\n")
      );
    }
  );

  server.registerPrompt(
    "trueprice_budget_finder",
    {
      title: "TruePrice All-In Budget Meal Finder",
      description:
        "Guided workflow combining Swiggy's official MCP (for live user-authenticated menus/coupons/carts) with TruePrice's pure calculation engine MCP.",
      argsSchema: {
        query: z.string().describe("Meal request with budget cap, e.g. 'roll and pizza under ₹250'")
      }
    },
    ({ query }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Find the best all-in food options for: "${query}" using Swiggy's official MCP + TruePrice MCP.`,
              "Steps:",
              "1. Call TruePrice `parse_budget_intent` on the query to get structured dish intents, budget cap, and dietary filter.",
              "2. Using Swiggy Food MCP (keep calls minimal to respect gateway rate limits): call `get_addresses` (pick user's addressId), then `search_menu` / `get_restaurant_menu` and `fetch_food_coupons` for candidate restaurants.",
              "3. Pass the real restaurant, menu, and coupon bundles into TruePrice `rank_trueprice_options` (default sort: CHEAP_TO_MAX). Never invent dishes, prices, or discounts.",
              "4. Optionally call Swiggy Dineout MCP `search_restaurants_dineout` and feed real venues into TruePrice `compare_dineout_alternatives`.",
              "5. Present the Cheap → Max ladder, highlight the TruePrice Best Pick, show per-leg totals for any 2–3 store split carts, and show near-miss Swiggy One rescues if any.",
              "6. Before any order checkout: call `check_order_safety_cap`, load/verify ONE leg at a time with `update_food_cart` + `get_food_cart`, ask for explicit user confirmation per leg, and NEVER retry `place_food_order`."
            ].join("\n")
          }
        }
      ]
    })
  );

  return server;
}
