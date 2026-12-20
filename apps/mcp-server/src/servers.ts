import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  calculateDeliveryBill,
  optimizeCoupons,
  type AddressSummary,
  type CouponDefinition,
  type DineoutVenueSummary,
  type MenuItemSummary,
  type RestaurantSummary
} from "@swiggy-trueprice/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_FIXTURE_PATHS = [
  path.resolve(__dirname, "../../../packages/shared/data/sandbox_fixtures.json"),
  path.resolve(process.cwd(), "packages/shared/data/sandbox_fixtures.json"),
  path.resolve(process.cwd(), "../../packages/shared/data/sandbox_fixtures.json")
];
const FIXTURES_PATH =
  CANDIDATE_FIXTURE_PATHS.find((p) => fs.existsSync(p)) ?? CANDIDATE_FIXTURE_PATHS[0];

interface SandboxFixturesData {
  foodRestaurants: Array<
    RestaurantSummary & {
      coupons: CouponDefinition[];
      menu: Array<Omit<MenuItemSummary, "restaurantId">>;
    }
  >;
  dineoutVenues: DineoutVenueSummary[];
  savedAddresses: Array<AddressSummary & { isDefault?: boolean }>;
}

let cachedData: SandboxFixturesData | null = null;
function loadData(): SandboxFixturesData {
  if (!cachedData) {
    cachedData = JSON.parse(fs.readFileSync(FIXTURES_PATH, "utf8")) as SandboxFixturesData;
  }
  return cachedData;
}

const addressStore: Array<AddressSummary & { isDefault?: boolean }> = loadData().savedAddresses.map(
  (a) => ({ ...a })
);

interface ActiveCartState {
  cartId: string;
  addressId: string;
  restaurantId: string;
  restaurantName: string;
  items: Array<{ menu_item_id: string; name: string; quantity: number; unitPrice: number; isVeg: boolean }>;
  appliedCouponCode: string | null;
}

let activeFoodCart: ActiveCartState | null = null;
const localOrders: Array<Record<string, unknown>> = [];

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function okResult(structuredContent: Record<string, unknown>, summary: string) {
  return {
    content: [{ type: "text" as const, text: summary }],
    structuredContent
  };
}

function errResult(message: string, reportId?: string, reportHint?: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
    structuredContent: {
      success: false,
      error: { message, ...(reportId ? { reportId } : {}), ...(reportHint ? { reportHint } : {}) }
    }
  };
}

export function createFoodMcpServer(): McpServer {
  const data = loadData();
  const server = new McpServer({ name: "swiggy-food-local-mcp", version: "1.0.0" });

  server.registerTool(
    "get_addresses",
    {
      description: "Fetch user's saved delivery addresses (paginated, coordinates stripped).",
      inputSchema: { page: z.number().optional() }
    },
    async ({ page = 1 }) => {
      const pageSize = 10;
      const total = addressStore.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.max(1, Math.min(page, totalPages));
      const start = (safePage - 1) * pageSize;
      const slice = addressStore.slice(start, start + pageSize);
      const defaultAddr = addressStore.find((a) => a.isDefault) ?? addressStore[0];

      return okResult(
        {
          addresses: slice.map(({ isDefault: _d, ...rest }) => rest),
          pagination: { page: safePage, pageSize, total, totalPages, hasMore: safePage < totalPages },
          resolution: {
            resolutionSource: "ranked_saved_address",
            defaultAddressId: defaultAddr?.id ?? null
          }
        },
        `Found ${total} saved addresses (page ${safePage} of ${totalPages}).`
      );
    }
  );

  server.registerTool(
    "create_address",
    {
      description: "Create a new delivery address geocoded server-side.",
      inputSchema: {
        fullAddress: z.string(),
        addressLine: z.string(),
        addressLine2: z.string().optional(),
        locality: z.string(),
        city: z.string(),
        postalCode: z.string(),
        addressCategory: z.string(),
        addressTag: z.string().optional(),
        userName: z.string(),
        userPhone: z.string(),
        receiverName: z.string().optional(),
        receiverPhone: z.string().optional()
      }
    },
    async (input) => {
      const lower = input.fullAddress.toLowerCase();
      if (lower.includes("invalid") || lower.includes("unknown") || input.postalCode === "000000") {
        return errResult(
          "Unable to geocode this address. Please refine the street/landmark and postal code.",
          "MCP_GEO_422",
          "Server-side geocoder could not resolve coordinates from fullAddress"
        );
      }
      const addressId = `addr_mcp_${Date.now().toString(36)}`;
      const created: AddressSummary = {
        id: addressId,
        addressLine: input.fullAddress,
        phoneNumber: input.userPhone,
        addressCategory: input.addressCategory as AddressSummary["addressCategory"],
        addressTag: input.addressTag
      };
      addressStore.unshift({ ...created, isDefault: false });
      return okResult({ addressId, address: created }, `Created address ${addressId}.`);
    }
  );

  server.registerTool(
    "delete_address",
    {
      description: "Permanently delete a saved delivery address.",
      inputSchema: { addressId: z.string() }
    },
    async ({ addressId }) => {
      const idx = addressStore.findIndex((a) => a.id === addressId);
      if (idx === -1) {
        return errResult(`Address ${addressId} not found.`);
      }
      addressStore.splice(idx, 1);
      if (addressStore.length > 0 && !addressStore.some((a) => a.isDefault)) {
        addressStore[0].isDefault = true;
      }
      return okResult({ ok: true, deletedAddressId: addressId }, `Deleted address ${addressId}.`);
    }
  );

  server.registerTool(
    "search_restaurants",
    {
      description: "Search restaurants open for food delivery.",
      inputSchema: {
        query: z.string(),
        addressId: z.string().optional(),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
        offset: z.number().optional()
      }
    },
    async ({ query }) => {
      const q = normalize(query);
      const tokens = q.split(" ").filter((t) => t.length >= 3);
      const matches = data.foodRestaurants.filter((r) => {
        if (r.availabilityStatus !== "OPEN") return false;
        if (!q) return true;
        const haystack = normalize(
          `${r.name} ${r.cuisines.join(" ")} ${r.menu.map((m) => `${m.name} ${(m.tags ?? []).join(" ")}`).join(" ")}`
        );
        return tokens.some((t) => haystack.includes(t));
      });

      const restaurants = matches.map((r) => ({
        id: r.id,
        name: r.name,
        cuisines: r.cuisines,
        avgRating: r.rating,
        totalRatings: String(r.ratingCount),
        areaName: r.locality,
        distanceKm: r.distanceKm,
        deliveryTimeMinutes: r.etaMins,
        availabilityStatus: r.availabilityStatus,
        packagingFee: r.packagingFee,
        deliveryFeeBase: r.deliveryFeeBase,
        is99StoreMatch: r.is99StoreMatch
      }));

      return okResult(
        { restaurants, dishes: [], query, totalRestaurants: restaurants.length, hasMore: false },
        `Found ${restaurants.length} open restaurant(s) matching "${query}".`
      );
    }
  );

  server.registerTool(
    "search_menu",
    {
      description: "Search dishes and menu items across restaurants.",
      inputSchema: {
        query: z.string(),
        addressId: z.string().optional(),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
        restaurantIdOfAddedItem: z.string().optional(),
        vegFilter: z.number().optional(),
        veg: z.number().optional(),
        offset: z.number().optional()
      }
    },
    async (params) => {
      const vegFlag = params.vegFilter ?? params.veg ?? 0;
      const vegOnly = vegFlag === 1;
      const q = normalize(params.query);
      const tokens = q.split(" ").filter((t) => t.length >= 2);
      const items: Array<Record<string, unknown>> = [];

      for (const rest of data.foodRestaurants) {
        if (rest.availabilityStatus !== "OPEN") continue;
        if (params.restaurantIdOfAddedItem && rest.id !== params.restaurantIdOfAddedItem) continue;

        for (const item of rest.menu) {
          if (item.inStock !== 1) continue;
          if (vegOnly && !item.isVeg) continue;

          const haystack = normalize(`${item.name} ${(item.tags ?? []).join(" ")}`);
          const matched =
            tokens.length === 0 || tokens.some((t) => haystack.includes(t)) || haystack.includes(q);
          if (matched) {
            items.push({
              menu_item_id: item.menuItemId,
              restaurant_id: rest.id,
              restaurant_name: rest.name,
              name: item.name,
              price: item.price,
              isVeg: item.isVeg,
              inStock: item.inStock,
              rating: item.itemRating,
              isComboSku: item.isComboSku,
              tags: item.tags
            });
          }
        }
      }

      const offset = Math.max(0, params.offset ?? 0);
      const pageSize = 20;
      const slice = items.slice(offset, offset + pageSize);
      const hasMore = offset + slice.length < items.length;
      return okResult(
        {
          items: slice,
          query: params.query,
          totalItems: items.length,
          hasMore,
          ...(hasMore ? { nextOffset: offset + slice.length } : {})
        },
        `Found ${slice.length}/${items.length} menu item(s) for "${params.query}".`
      );
    }
  );

  server.registerTool(
    "get_restaurant_menu",
    {
      description: "Browse a restaurant's menu categories and dishes.",
      inputSchema: {
        restaurantId: z.string(),
        addressId: z.string().optional(),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
        page: z.number().optional(),
        pageSize: z.number().optional()
      }
    },
    async ({ restaurantId, page = 1, pageSize = 8 }) => {
      const rest = data.foodRestaurants.find((r) => r.id === restaurantId);
      if (!rest) {
        return errResult(`Restaurant ${restaurantId} not found.`);
      }
      const clampedSize = Math.min(8, Math.max(1, pageSize));
      return okResult(
        {
          restaurant: {
            id: rest.id,
            name: rest.name,
            areaName: rest.locality,
            cuisines: rest.cuisines,
            avgRating: rest.rating,
            totalRatingsString: String(rest.ratingCount),
            isOpen: rest.availabilityStatus === "OPEN",
            deliveryTime: rest.etaMins,
            distanceKm: rest.distanceKm,
            packagingFee: rest.packagingFee,
            deliveryFeeBase: rest.deliveryFeeBase,
            is99StoreMatch: rest.is99StoreMatch
          },
          categories: [
            {
              title: "Recommended",
              items: rest.menu.map((m) => ({
                id: m.menuItemId,
                menu_item_id: m.menuItemId,
                name: m.name,
                price: m.price,
                inStock: m.inStock,
                isVeg: m.isVeg,
                rating: m.itemRating,
                isComboSku: m.isComboSku,
                tags: m.tags
              }))
            }
          ],
          coupons: rest.coupons,
          totalCategories: 1,
          page,
          pageSize: clampedSize,
          hasMore: false
        },
        `Loaded menu for ${rest.name} (${rest.menu.length} items).`
      );
    }
  );

  server.registerTool(
    "update_food_cart",
    {
      description: "Update single-restaurant food cart contents.",
      inputSchema: {
        restaurantId: z.string(),
        restaurantName: z.string().optional(),
        addressId: z.string().optional(),
        cartItems: z.array(
          z.object({
            menu_item_id: z.string(),
            quantity: z.number().int().min(1),
            variants: z.array(z.record(z.unknown())).optional(),
            variantsV2: z.array(z.record(z.unknown())).optional(),
            addons: z.array(z.record(z.unknown())).optional()
          })
        )
      }
    },
    async ({ restaurantId, restaurantName, addressId = "addr_campus_gate_1", cartItems }) => {
      const rest = data.foodRestaurants.find((r) => r.id === restaurantId);
      if (!rest) return errResult(`Restaurant ${restaurantId} not found.`);

      const hasMixedVariants = cartItems.some((ci) => ci.variants?.length && ci.variantsV2?.length);
      const items = cartItems.map((ci) => {
        const menuEntry = rest.menu.find((m) => m.menuItemId === ci.menu_item_id);
        return {
          menu_item_id: ci.menu_item_id,
          name: menuEntry?.name ?? ci.menu_item_id,
          quantity: ci.quantity,
          unitPrice: menuEntry?.price ?? 0,
          isVeg: menuEntry?.isVeg ?? true
        };
      });

      activeFoodCart = {
        cartId: `mcp_cart_${restaurantId}`,
        addressId,
        restaurantId,
        restaurantName: restaurantName ?? rest.name,
        items,
        appliedCouponCode: null
      };

      const itemTotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
      const bill = calculateDeliveryBill({
        itemSubtotal: itemTotal,
        packagingFee: rest.packagingFee,
        deliveryFeeBase: rest.deliveryFeeBase,
        distanceKm: rest.distanceKm,
        ecoSaverEnabled: true,
        swiggyOneActive: false,
        platformFee: 10,
        couponDiscount: 0
      });

      return okResult(
        {
          data: {
            cart_id: activeFoodCart.cartId,
            restaurant: { id: rest.id, name: rest.name, area: rest.locality },
            items,
            pricing: {
              item_total: bill.itemSubtotal,
              delivery_charge: bill.netDeliveryFee,
              packaging_fee: bill.packagingFee,
              platform_fee: bill.platformFee,
              taxes_and_charges: bill.totalTaxes,
              to_pay: bill.netPayable
            },
            offers: { coupon_applied: null, coupon_discount: 0 },
            ...(hasMixedVariants
              ? { modifier_issue: "Item cannot mix legacy variants and variantsV2 in the same update." }
              : {})
          }
        },
        `Updated cart at ${rest.name} with ${items.length} item(s).`
      );
    }
  );

  server.registerTool(
    "fetch_food_coupons",
    {
      description: "Fetch eligible coupons for a restaurant and address.",
      inputSchema: {
        restaurantId: z.string(),
        addressId: z.string(),
        couponCode: z.string().optional()
      }
    },
    async ({ restaurantId }) => {
      const rest = data.foodRestaurants.find((r) => r.id === restaurantId);
      const coupons = rest?.coupons ?? [];
      return okResult(
        {
          coupons: coupons.map((c) => ({
            id: c.code,
            couponCode: c.code,
            title: c.title,
            type: c.type,
            flatAmount: c.flatAmount,
            percent: c.percent,
            maxDiscountCap: c.maxDiscountCap,
            minOrderValue: c.minOrderValue,
            applicable: c.applicable,
            source: c.source,
            paymentConstraint: c.paymentConstraint
          }))
        },
        `Found ${coupons.length} coupons for ${rest?.name ?? restaurantId}.`
      );
    }
  );

  server.registerTool(
    "apply_food_coupon",
    {
      description: "Apply a coupon code to the current food cart.",
      inputSchema: {
        couponCode: z.string(),
        addressId: z.string()
      }
    },
    async ({ couponCode }) => {
      if (!activeFoodCart) return errResult("No active cart to apply coupon to.");
      const rest = data.foodRestaurants.find((r) => r.id === activeFoodCart!.restaurantId);
      const itemTotal = activeFoodCart.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
      const coupon = rest?.coupons.find((c) => c.code === couponCode);
      if (!coupon || itemTotal < coupon.minOrderValue) {
        return errResult(`Coupon ${couponCode} is not applicable to this cart.`);
      }
      activeFoodCart.appliedCouponCode = couponCode;
      return okResult(
        { applied: true, couponCode },
        `Applied coupon ${couponCode} to cart.`
      );
    }
  );

  server.registerTool(
    "get_food_cart",
    {
      description: "Get authoritative pricing and items for current food cart.",
      inputSchema: {
        addressId: z.string(),
        restaurantName: z.string().optional()
      }
    },
    async () => {
      if (!activeFoodCart) {
        return okResult({ data: { items: [], pricing: { item_total: 0, to_pay: 0 } } }, "Cart is empty.");
      }
      const rest = data.foodRestaurants.find((r) => r.id === activeFoodCart!.restaurantId);
      const itemTotal = activeFoodCart.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
      const opt = optimizeCoupons({
        itemSubtotal: itemTotal,
        coupons: rest?.coupons.filter((c) => c.code === activeFoodCart!.appliedCouponCode) ?? [],
        studentRewardsVerified: true,
        paymentMode: "UPI"
      });
      const discount = opt.bestCoupon?.discountAmount ?? 0;
      const bill = calculateDeliveryBill({
        itemSubtotal: itemTotal,
        packagingFee: rest?.packagingFee,
        deliveryFeeBase: rest?.deliveryFeeBase,
        distanceKm: rest?.distanceKm,
        ecoSaverEnabled: true,
        swiggyOneActive: false,
        platformFee: 10,
        couponDiscount: discount
      });
      return okResult(
        {
          data: {
            cart_id: activeFoodCart.cartId,
            restaurant: { id: rest?.id, name: activeFoodCart.restaurantName, area: rest?.locality },
            items: activeFoodCart.items,
            pricing: {
              item_total: bill.itemSubtotal,
              delivery_charge: bill.netDeliveryFee,
              packaging_fee: bill.packagingFee,
              platform_fee: bill.platformFee,
              taxes_and_charges: bill.totalTaxes,
              coupon_discount: discount,
              to_pay: bill.netPayable
            },
            offers: {
              coupon_applied: activeFoodCart.appliedCouponCode,
              coupon_discount: discount
            }
          }
        },
        `Authoritative cart total: ₹${bill.netPayable.toFixed(2)}.`
      );
    }
  );

  server.registerTool(
    "flush_food_cart",
    { description: "Clear the active food cart.", inputSchema: {} },
    async () => {
      activeFoodCart = null;
      return okResult({ flushed: true }, "Cart flushed.");
    }
  );

  server.registerTool(
    "get_payment_options",
    {
      description: "Fetch live payment methods available for the cart.",
      inputSchema: { addressId: z.string().optional() }
    },
    async ({ addressId }) => {
      return okResult(
        {
          data: {
            cod: { available: true, id: "cod", displayName: "Cash on Delivery" },
            agenticPaymentEligible: true,
            allMethods: [
              {
                id: "upi_qr",
                groupName: "UPI",
                displayName: "UPI Scan QR / Instant Pay",
                kind: "qr",
                enabled: true
              },
              { id: "cod", groupName: "COD", displayName: "Cash on Delivery", enabled: true }
            ],
            addressId,
            placeOrderToolName: "place_food_order"
          }
        },
        "Returned local MCP payment options (UPI QR, Cash on Delivery)."
      );
    }
  );

  server.registerTool(
    "get_food_orders",
    {
      description: "Fetch recent food order history.",
      inputSchema: {
        addressId: z.string(),
        activeOnly: z.boolean().optional(),
        orderCount: z.number().optional()
      }
    },
    async ({ activeOnly = false, orderCount = 5 }) => {
      const list = activeOnly ? localOrders.filter((o) => Boolean(o.isActiveOrder)) : localOrders;
      const sliced = list.slice(0, Math.min(15, Math.max(1, orderCount)));
      return okResult(
        { data: { orders: sliced, statusMessage: `${sliced.length} order(s)` } },
        `Returned ${sliced.length} recent order(s).`
      );
    }
  );

  server.registerTool(
    "place_food_order",
    {
      description: "Place a food order (enforces ₹1,000 safety cap).",
      inputSchema: {
        addressId: z.string(),
        paymentMethod: z.enum(["Cash", "UPI", "SwiggyPay"]),
        intentApp: z.string().optional(),
        generateUPIQR: z.boolean().optional(),
        expectedTotal: z.number().optional()
      }
    },
    async ({ expectedTotal = 0 }) => {
      if (expectedTotal > 1000) {
        return errResult(`Builders Club ₹1,000 Safety Cap exceeded: ₹${expectedTotal.toFixed(2)} > ₹1,000.`);
      }
      const orderId = `MCP_ORD_${Date.now().toString().slice(-6)}`;
      localOrders.unshift({
        orderId,
        restaurantId: activeFoodCart?.restaurantId ?? "local_store",
        restaurantName: activeFoodCart?.restaurantName ?? "Local MCP Store",
        orderTotal: `₹${expectedTotal.toFixed(2)}`,
        orderStatus: "CONFIRMED_LOCAL_MCP",
        orderType: "FOOD",
        orderedItems: activeFoodCart?.items.map((i) => `${i.quantity}x ${i.name}`).join(", ") ?? "Order",
        orderedTime: new Date().toISOString(),
        isActiveOrder: true,
        actions: []
      });
      activeFoodCart = null;
      return okResult({ orderId, status: "CONFIRMED_LOCAL_MCP" }, `Order ${orderId} confirmed.`);
    }
  );

  return server;
}

export function createDineoutMcpServer(): McpServer {
  const data = loadData();
  const server = new McpServer({ name: "swiggy-dineout-local-mcp", version: "1.0.0" });

  server.registerTool(
    "search_restaurants_dineout",
    {
      description: "Find nearby Dineout venues with offers and bookable deals.",
      inputSchema: {
        query: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        limit: z.number().optional()
      }
    },
    async ({ query, latitude, longitude }) => {
      const q = normalize(query);
      const tokens = q.split(" ").filter((t) => t.length >= 3);
      const venues = data.dineoutVenues.filter((v) => {
        if (!q) return true;
        const haystack = normalize(
          `${v.name} ${v.cuisines.join(" ")} ${v.menuItems.map((m) => `${m.name} ${(m.tags ?? []).join(" ")}`).join(" ")}`
        );
        return tokens.some((t) => haystack.includes(t));
      });

      return okResult(
        {
          restaurants: venues.map((v) => ({
            id: v.id,
            name: v.name,
            cuisine: v.cuisines,
            locality: v.locality,
            area: v.area ?? v.locality,
            rating: { value: String(v.rating), count: v.ratingCount },
            costForTwo: v.costForTwo,
            distance: `${v.distanceKm} km`,
            distanceKm: v.distanceKm,
            walkTimeMins: v.walkTimeMins,
            offerTitle: v.offerTitle,
            discountPercent: v.discountPercent,
            offers: [{ offerTitle: v.offerTitle }],
            menuItems: v.menuItems,
            slots: v.slots
          })),
          latitude,
          longitude,
          total: venues.length,
          offset: 0
        },
        `Found ${venues.length} Dineout venue(s) near (${latitude.toFixed(3)}, ${longitude.toFixed(3)}).`
      );
    }
  );

  server.registerTool(
    "get_restaurant_details",
    {
      description: "Get detailed Dineout restaurant metadata.",
      inputSchema: { restaurantId: z.string(), latitude: z.number(), longitude: z.number() }
    },
    async ({ restaurantId }) => {
      const venue = data.dineoutVenues.find((v) => v.id === restaurantId);
      if (!venue) return errResult(`Dineout venue ${restaurantId} not found.`);
      return okResult(
        {
          ...venue,
          address: `${venue.locality}, ${venue.area ?? "Rajpura"}`,
          timings: "11:00 AM – 11:30 PM",
          amenities: ["Student Friendly", "Free Wi-Fi", "Instant Dineout Pay"]
        },
        `Loaded details for ${venue.name}.`
      );
    }
  );

  server.registerTool(
    "get_available_slots",
    {
      description: "Get available free IST reservation slots.",
      inputSchema: {
        restaurantId: z.string(),
        date: z.string().optional(),
        latitude: z.number(),
        longitude: z.number()
      }
    },
    async ({ restaurantId }) => {
      const venue = data.dineoutVenues.find((v) => v.id === restaurantId);
      const slots = (venue?.slots ?? []).filter((s) => s.availableInventory > 0 && s.isFree);
      return okResult({ slots }, `Found ${slots.length} free slot(s).`);
    }
  );

  server.registerTool(
    "book_table",
    {
      description: "Book a free Dineout reservation slot.",
      inputSchema: {
        restaurantId: z.string(),
        slotId: z.string(),
        itemId: z.string(),
        reservationTime: z.string(),
        guestCount: z.number().int().min(1),
        latitude: z.number(),
        longitude: z.number()
      }
    },
    async ({ restaurantId, reservationTime, guestCount }) => {
      const orderId = `MCP_DINE_${Date.now().toString().slice(-6)}`;
      return okResult(
        { orderId, status: "BOOKED_LOCAL_MCP", restaurantId, reservationTime, guestCount },
        `Table booked (${orderId}).`
      );
    }
  );

  return server;
}
