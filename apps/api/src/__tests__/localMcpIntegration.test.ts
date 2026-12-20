import { once } from "events";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalMcpApp } from "../../../mcp-server/src/index.js";
import { LiveSwiggyMcpProvider, clearLiveMcpCaches } from "../mcp/liveSwiggyMcpProvider.js";

describe("Real Streamable HTTP MCP Integration (apps/mcp-server <-> LiveSwiggyMcpProvider)", () => {
  const mcpApp = createLocalMcpApp();
  let server: ReturnType<typeof mcpApp.listen>;
  let baseUrl = "";

  beforeAll(async () => {
    clearLiveMcpCaches();
    server = mcpApp.listen(0);
    await once(server, "listening");
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    clearLiveMcpCaches();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("executes real JSON-RPC MCP initialize + tools/call across /food and /dineout", async () => {
    const provider = new LiveSwiggyMcpProvider(undefined, undefined, undefined, {
      mode: "SANDBOX",
      foodUrl: `${baseUrl}/food`,
      dineoutUrl: `${baseUrl}/dineout`,
      useOAuth: false,
      politeDelayMs: 0
    });

    const addrs = await provider.getAddresses(1);
    expect(addrs.defaultAddressId).toBe("addr_campus_gate_1");
    expect(addrs.addresses.length).toBeGreaterThanOrEqual(3);

    const restaurants = await provider.searchRestaurants({
      query: "pizza",
      addressId: addrs.defaultAddressId ?? undefined,
      lat: 30.5161,
      lng: 76.6598
    });
    expect(restaurants.some((r) => r.name === "OvenStory Campus Express")).toBe(true);

    const pizzaItems = await provider.searchMenu({
      query: "pizza",
      addressId: addrs.defaultAddressId ?? undefined,
      lat: 30.5161,
      lng: 76.6598,
      vegOnly: true
    });
    expect(pizzaItems.some((i) => i.name.includes("Margherita"))).toBe(true);

    const osMenu = await provider.getRestaurantMenu({
      restaurantId: "rest_ovenstory_01",
      addressId: addrs.defaultAddressId ?? undefined
    });
    expect(osMenu.restaurant?.name).toBe("OvenStory Campus Express");
    expect(osMenu.items.length).toBe(3);

    const cartProbe = await provider.probeLiveCart({
      sessionId: "mcp_test_sess",
      addressId: addrs.defaultAddressId ?? "addr_campus_gate_1",
      restaurantId: "rest_ovenstory_01",
      restaurantName: "OvenStory Campus Express",
      cartItems: [
        {
          menuItemId: "item_os_margherita",
          name: "Margherita Personal Pizza (7 inch)",
          quantity: 1,
          unitPrice: 139,
          isVeg: true,
          matchedIntentIds: ["intent_1"],
          isComboSku: false
        },
        {
          menuItemId: "item_os_peri_fries",
          name: "Peri-Peri Crinkle Fries",
          quantity: 1,
          unitPrice: 69,
          isVeg: true,
          matchedIntentIds: ["intent_2"],
          isComboSku: false
        }
      ],
      paymentMode: "UPI",
      preferredCouponCode: "CAMPUS70",
      studentRewardsVerified: true,
      ecoSaverEnabled: true,
      swiggyOneActive: false
    });

    expect(cartProbe.appliedCoupon?.code).toBe("CAMPUS70");
    expect(cartProbe.authoritativeBill.netPayable).toBe(194.87);

    const dineout = await provider.searchDineout({ query: "pizza", lat: 30.5161, lng: 76.6598 });
    expect(dineout.some((d) => d.name === "The Crust Patio")).toBe(true);

    const paymentOptions = await provider.getPaymentOptions({ addressId: addrs.defaultAddressId ?? undefined });
    expect(paymentOptions.allMethods.some((m) => m.paymentMethodParam === "UPI")).toBe(true);
    expect(paymentOptions.codAvailable).toBe(true);

    const page = await provider.searchMenuPaginated({
      query: "pizza",
      addressId: addrs.defaultAddressId ?? undefined,
      lat: 30.5161,
      lng: 76.6598,
      vegOnly: true,
      offset: 0
    });
    expect(page.items.length).toBeGreaterThan(0);

    const placed = await provider.placeFoodOrder({
      addressId: addrs.defaultAddressId ?? "addr_campus_gate_1",
      paymentMethod: "UPI",
      expectedTotal: 194.87
    });
    expect(placed.status).toBe("CONFIRMED_LOCAL_MCP");

    const orders = await provider.getFoodOrders({
      addressId: addrs.defaultAddressId ?? "addr_campus_gate_1",
      orderCount: 5
    });
    expect(orders.orders.some((o) => o.orderId === placed.orderId)).toBe(true);
  });
});
