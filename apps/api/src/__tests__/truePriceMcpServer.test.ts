import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_PATH = path.resolve(__dirname, "../../../../packages/shared/data/sandbox_fixtures.json");

interface FixtureFile {
  foodRestaurants: Array<{
    id: string;
    name: string;
    availabilityStatus: "OPEN" | "CLOSED";
    cuisines: string[];
    locality: string;
    distanceKm: number;
    etaMins: number;
    rating: number;
    ratingCount: number;
    packagingFee?: number;
    deliveryFeeBase?: number;
    is99StoreMatch?: boolean;
    coupons: Array<Record<string, unknown>>;
    menu: Array<Record<string, unknown>>;
  }>;
  dineoutVenues: Array<Record<string, unknown>>;
}

const fixtures = JSON.parse(fs.readFileSync(FIXTURES_PATH, "utf8")) as FixtureFile;

describe("TruePrice Math Engine MCP Server (/mcp)", () => {
  let server: http.Server;
  let baseUrl: string;
  let client: Client;
  const originalFlag = process.env.ENABLE_TRUEPRICE_MCP;

  beforeAll(async () => {
    delete process.env.ENABLE_TRUEPRICE_MCP;
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test server");
    baseUrl = `http://127.0.0.1:${addr.port}`;

    client = new Client({ name: "trueprice-mcp-test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`));
    await client.connect(transport);
  });

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.ENABLE_TRUEPRICE_MCP;
    else process.env.ENABLE_TRUEPRICE_MCP = originalFlag;
  });

  afterAll(async () => {
    await client?.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it("lists all 6 read-only TruePrice tools and the workflow prompt", async () => {
    const toolsRes = await client.listTools();
    const names = toolsRes.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "calculate_trueprice_bill",
      "check_order_safety_cap",
      "compare_dineout_alternatives",
      "parse_budget_intent",
      "rank_trueprice_options",
      "score_cart_option"
    ]);
    for (const tool of toolsRes.tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }

    const promptsRes = await client.listPrompts();
    expect(promptsRes.prompts.map((p) => p.name)).toContain("trueprice_budget_finder");

    const prompt = await client.getPrompt({
      name: "trueprice_budget_finder",
      arguments: { query: "roll and pizza under ₹250" }
    });
    expect(prompt.messages.length).toBeGreaterThan(0);
  });

  it("parses natural-language budget intent accurately", async () => {
    const res = await client.callTool({
      name: "parse_budget_intent",
      arguments: { query: "roll and pizza under ₹250" }
    });
    const sc = res.structuredContent as { intent: { budgetCapInr: number; items: Array<{ label: string }> } };
    expect(sc.intent.budgetCapInr).toBe(250);
    expect(sc.intent.items.map((i) => i.label)).toEqual(["roll", "pizza"]);
  });

  it("calculates exact bill, UPI coupon constraint, Swiggy One waiver, and ₹1,000 cap flag", async () => {
    const res = await client.callTool({
      name: "calculate_trueprice_bill",
      arguments: {
        itemSubtotal: 160,
        packagingFee: 10,
        deliveryFeeBase: 25,
        ecoSaverEnabled: true,
        swiggyOneActive: true,
        platformFee: 10,
        paymentMode: "UPI",
        coupons: [
          {
            code: "UPI20",
            title: "₹20 off UPI",
            type: "FLAT",
            flatAmount: 20,
            minOrderValue: 100,
            applicable: true,
            source: "PAYMENT_PROMO",
            paymentConstraint: "UPI_ONLY"
          }
        ]
      }
    });
    const sc = res.structuredContent as {
      bill: { netDeliveryFee: number; swiggyOneWaiver: number; couponDiscount: number; netPayable: number };
      bestCoupon: { code: string };
      exceedsSafetyCap: boolean;
    };
    expect(sc.bill.netDeliveryFee).toBe(0);
    expect(sc.bill.swiggyOneWaiver).toBe(25);
    expect(sc.bestCoupon.code).toBe("UPI20");
    expect(sc.bill.couponDiscount).toBe(20);
    // (160-20) + 10 = 150 * 1.05 = 157.50; platform 10 * 1.18 = 11.80 -> 169.30
    expect(sc.bill.netPayable).toBeCloseTo(169.3, 2);
    expect(sc.exceedsSafetyCap).toBe(false);

    const codRes = await client.callTool({
      name: "calculate_trueprice_bill",
      arguments: {
        itemSubtotal: 1100,
        paymentMode: "COD",
        coupons: [
          {
            code: "UPI20",
            type: "FLAT",
            flatAmount: 20,
            minOrderValue: 100,
            paymentConstraint: "UPI_ONLY"
          }
        ]
      }
    });
    const codSc = codRes.structuredContent as { bestCoupon: null; exceedsSafetyCap: boolean };
    expect(codSc.bestCoupon).toBeNull();
    expect(codSc.exceedsSafetyCap).toBe(true);
  });

  it("ranks 1-store + 2-store split carts Cheap -> Max and handles honest zero-result", async () => {
    const bundles = fixtures.foodRestaurants.map((r) => ({
      restaurant: {
        id: r.id,
        name: r.name,
        availabilityStatus: r.availabilityStatus,
        cuisines: r.cuisines,
        locality: r.locality,
        distanceKm: r.distanceKm,
        etaMins: r.etaMins,
        rating: r.rating,
        ratingCount: r.ratingCount,
        packagingFee: r.packagingFee,
        deliveryFeeBase: r.deliveryFeeBase,
        is99StoreMatch: r.is99StoreMatch
      },
      menu: r.menu,
      coupons: r.coupons
    }));

    const res = await client.callTool({
      name: "rank_trueprice_options",
      arguments: {
        bundles,
        query: "roll and pizza under ₹250",
        sortMode: "CHEAP_TO_MAX",
        storeFilter: "ALL"
      }
    });
    const sc = res.structuredContent as {
      results: Array<{ cartCandidateId: string; isSplitCart: boolean; bill: { netPayable: number }; legs: unknown[] }>;
      meta: { singleStoreCount: number; multiStoreCount: number; bestSmartPickCartId: string };
    };
    expect(sc.results.length).toBeGreaterThanOrEqual(4);
    expect(sc.meta.singleStoreCount).toBeGreaterThan(0);
    expect(sc.meta.multiStoreCount).toBeGreaterThan(0);
    expect(sc.meta.bestSmartPickCartId).toBeTruthy();
    for (let i = 1; i < sc.results.length; i++) {
      expect(sc.results[i].bill.netPayable).toBeGreaterThanOrEqual(sc.results[i - 1].bill.netPayable);
    }

    const splitOnly = await client.callTool({
      name: "rank_trueprice_options",
      arguments: {
        bundles,
        query: "roll and pizza under ₹250",
        storeFilter: "MULTI_STORE"
      }
    });
    const splitSc = splitOnly.structuredContent as { results: Array<{ isSplitCart: boolean; legs: unknown[] }> };
    expect(splitSc.results.length).toBeGreaterThan(0);
    expect(splitSc.results.every((r) => r.isSplitCart && r.legs.length >= 2)).toBe(true);

    const zeroRes = await client.callTool({
      name: "rank_trueprice_options",
      arguments: {
        bundles,
        query: "sushi and matcha under ₹150"
      }
    });
    const zeroSc = zeroRes.structuredContent as {
      results: unknown[];
      meta: { suggestedBudgetBumpInr: number | null };
    };
    expect(zeroSc.results).toHaveLength(0);
    expect(zeroSc.meta.suggestedBudgetBumpInr).toBeGreaterThan(150);

    const badRes = await client.callTool({
      name: "rank_trueprice_options",
      arguments: { bundles }
    });
    expect(badRes.isError).toBe(true);
  });

  it("scores carts, compares Dineout honestly, and checks per-leg ₹1,000 safety cap", async () => {
    const scoreRes = await client.callTool({
      name: "score_cart_option",
      arguments: {
        restaurantRating: 4.5,
        ratingCount: 500,
        etaMins: 25,
        itemRatings: [4.6, 4.4],
        itemSubtotal: 190,
        netPayable: 192,
        grossWithoutDiscounts: 260,
        budgetCapInr: 200,
        appliedCouponCode: "DOM80"
      }
    });
    const scoreSc = scoreRes.structuredContent as { bayesianRating: number; score: { compositeScore: number } };
    expect(scoreSc.bayesianRating).toBeGreaterThan(4.4);
    expect(scoreSc.score.compositeScore).toBeGreaterThan(75);

    const dineLiveRes = await client.callTool({
      name: "compare_dineout_alternatives",
      arguments: {
        venues: [
          {
            id: "do_live_1",
            name: "Live Bistro",
            locality: "Campus Road",
            distanceKm: 0.7,
            walkTimeMins: 9,
            rating: 4.5,
            ratingCount: 400,
            offerTitle: "Flat 20% off total bill",
            menuItems: [],
            slots: []
          }
        ],
        query: "pizza under ₹250",
        bestDeliveryNetPayable: 195,
        bestDeliveryRating: 4.1
      }
    });
    const dineLiveSc = dineLiveRes.structuredContent as {
      dineoutComparison: { comparisonMode: string; estimatedDiscount: number };
    };
    expect(dineLiveSc.dineoutComparison.comparisonMode).toBe("LIVE_OFFER_ESTIMATE");
    expect(dineLiveSc.dineoutComparison.estimatedDiscount).toBe(0);

    const rainRes = await client.callTool({
      name: "compare_dineout_alternatives",
      arguments: {
        venues: fixtures.dineoutVenues,
        query: "pizza and fries under ₹200",
        weatherCondition: "RAINY"
      }
    });
    expect((rainRes.structuredContent as { dineoutComparison: null }).dineoutComparison).toBeNull();

    const capPass = await client.callTool({
      name: "check_order_safety_cap",
      arguments: {
        legs: [
          { restaurantName: "Store A", netPayable: 650 },
          { restaurantName: "Store B", netPayable: 700 }
        ],
        budgetCapInr: 1500
      }
    });
    expect((capPass.structuredContent as { allLegsWithinSafetyCap: boolean }).allLegsWithinSafetyCap).toBe(true);

    const capBlock = await client.callTool({
      name: "check_order_safety_cap",
      arguments: {
        legs: [{ restaurantName: "Pricey Store", netPayable: 1050 }]
      }
    });
    expect((capBlock.structuredContent as { allLegsWithinSafetyCap: boolean }).allLegsWithinSafetyCap).toBe(false);
  });

  it("isolates /mcp CORS from cookie CSRF guard while keeping /api protected, and supports instant reversal", async () => {
    const getRes = await fetch(`${baseUrl}/mcp`);
    expect(getRes.status).toBe(405);

    const postMcpExternalOrigin = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Origin: "https://claude.ai"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
    });
    expect(postMcpExternalOrigin.status).toBe(200);
    expect(postMcpExternalOrigin.headers.get("access-control-allow-origin")).toBe("*");

    const evilApiPost = await fetch(`${baseUrl}/api/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: "{}"
    });
    expect(evilApiPost.status).toBe(403);

    // Verify instant runtime rollback via ENABLE_TRUEPRICE_MCP=false
    process.env.ENABLE_TRUEPRICE_MCP = "false";
    const healthOff = await fetch(`${baseUrl}/api/health`).then((r) => r.json() as Promise<{ truePriceMcpEnabled: boolean }>);
    expect(healthOff.truePriceMcpEnabled).toBe(false);
    const disabledPost = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    expect(disabledPost.status).toBe(404);
    const disabledGet = await fetch(`${baseUrl}/mcp`);
    expect(disabledGet.status).toBe(404);
  });
});
