import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  calculateDeliveryBill,
  optimizeCoupons,
  type AddressListResponse,
  type AddressSummary,
  type CouponDefinition,
  type CreateAddressInput,
  type CreateAddressResponse,
  type DineoutSlot,
  type DineoutVenueDetail,
  type DineoutVenueSummary,
  type FoodOrderSummary,
  type MenuItemSummary,
  type PaymentOptionsResponse,
  type RestaurantSummary
} from "@swiggy-trueprice/shared";
import { config } from "../config.js";
import { CartSessionLock, sharedCartSessionLock } from "./cartSessionLock.js";
import {
  ExpectedBusinessError,
  type ISwiggyMcpProvider,
  type ProbeLiveCartResult,
  type RestaurantMenuResult,
  type SearchMenuPageResult
} from "./provider.interface.js";
import type { McpTraceCollector } from "./traceCollector.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_FIXTURE_PATHS = [
  path.resolve(__dirname, "../../../../packages/shared/data/sandbox_fixtures.json"),
  path.resolve(process.cwd(), "packages/shared/data/sandbox_fixtures.json"),
  path.resolve(process.cwd(), "../../packages/shared/data/sandbox_fixtures.json")
];
const FIXTURES_PATH =
  CANDIDATE_FIXTURE_PATHS.find((p) => fs.existsSync(p)) ?? CANDIDATE_FIXTURE_PATHS[0];

export interface SandboxFixtures {
  campusPresets: Array<{
    campusId: string;
    label: string;
    latitude: number;
    longitude: number;
    defaultAddressId: string;
  }>;
  quickPrompts: Array<{ label: string; query: string }>;
  foodRestaurants: Array<
    RestaurantSummary & {
      coupons: CouponDefinition[];
      menu: Array<Omit<MenuItemSummary, "restaurantId">>;
    }
  >;
  dineoutVenues: DineoutVenueSummary[];
  savedAddresses: Array<AddressSummary & { isDefault?: boolean }>;
}

let cachedFixtures: SandboxFixtures | null = null;
export function loadSandboxFixtures(): SandboxFixtures {
  if (!cachedFixtures) {
    const raw = fs.readFileSync(FIXTURES_PATH, "utf8");
    cachedFixtures = JSON.parse(raw) as SandboxFixtures;
  }
  return cachedFixtures;
}

// In-memory mutable address list for Sandbox demo CRUD
let sandboxAddressesStore: Array<AddressSummary & { isDefault?: boolean }> | null = null;
function getAddressStore(): Array<AddressSummary & { isDefault?: boolean }> {
  if (!sandboxAddressesStore) {
    sandboxAddressesStore = loadSandboxFixtures().savedAddresses.map((a) => ({ ...a }));
  }
  return sandboxAddressesStore;
}

export function resetSandboxAddressesForTesting(): void {
  sandboxAddressesStore = null;
}

const sandboxOrdersStore: FoodOrderSummary[] = [];

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export class CampusSandboxMcpProvider implements ISwiggyMcpProvider {
  public readonly mode = "SANDBOX" as const;
  private readonly fixtures: SandboxFixtures;
  private readonly trace?: McpTraceCollector;
  private readonly cartLock: CartSessionLock;

  constructor(trace?: McpTraceCollector, cartLock: CartSessionLock = sharedCartSessionLock) {
    this.fixtures = loadSandboxFixtures();
    this.trace = trace;
    this.cartLock = cartLock;
  }

  private async traced<T>(
    server: "swiggy-food" | "swiggy-dineout",
    toolName: string,
    argsPreview: Record<string, unknown>,
    work: () => { result: T; summary: string; resultPreview?: Record<string, unknown> }
  ): Promise<T> {
    if (!this.trace) {
      return work().result;
    }
    return this.trace.traceAsync(
      { server, toolName, mode: this.mode, argsPreview },
      async () => {
        // Light realistic jitter (8-22ms) for Inspector realism
        await new Promise((r) => setTimeout(r, 10));
        return work();
      }
    );
  }

  async getAddresses(page = 1): Promise<AddressListResponse> {
    const pageSize = 10;
    return this.traced("swiggy-food", "get_addresses", { page }, () => {
      const store = getAddressStore();
      const total = store.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.max(1, Math.min(page, totalPages));
      const start = (safePage - 1) * pageSize;
      const slice = store.slice(start, start + pageSize);
      const defaultAddr = store.find((a) => a.isDefault) ?? store[0];

      const response: AddressListResponse = {
        addresses: slice.map(({ isDefault: _d, ...rest }) => rest),
        defaultAddressId: defaultAddr?.id ?? null,
        pagination: {
          page: safePage,
          pageSize,
          total,
          totalPages,
          hasMore: safePage < totalPages
        },
        source: "SANDBOX"
      };
      return {
        result: response,
        summary: `Returned ${slice.length} saved address(es) (default: ${response.defaultAddressId ?? "none"})`,
        resultPreview: { total, defaultAddressId: response.defaultAddressId }
      };
    });
  }

  async createAddress(input: CreateAddressInput): Promise<CreateAddressResponse> {
    return this.traced(
      "swiggy-food",
      "create_address",
      {
        fullAddress: input.fullAddress,
        city: input.city,
        postalCode: input.postalCode,
        addressCategory: input.addressCategory
      },
      () => {
        const lower = input.fullAddress.toLowerCase();
        if (lower.includes("invalid") || lower.includes("unknown") || input.postalCode === "000000") {
          throw new ExpectedBusinessError(
            "Unable to geocode this address. Please refine the street/landmark and postal code.",
            422,
            "SBX_GEO_422",
            "Server-side geocoder could not resolve coordinates from fullAddress"
          );
        }

        const newId = `addr_sbx_${Date.now().toString(36)}`;
        const created: AddressSummary = {
          id: newId,
          addressLine: input.fullAddress,
          phoneNumber: input.userPhone,
          addressCategory: input.addressCategory,
          addressTag: input.addressTag
        };

        const store = getAddressStore();
        store.unshift({ ...created, isDefault: false });

        return {
          result: { addressId: newId, address: created, source: "SANDBOX" },
          summary: `Created address ${newId} (server-geocoded)`,
          resultPreview: { addressId: newId, addressCategory: created.addressCategory }
        };
      }
    );
  }

  async deleteAddress(addressId: string): Promise<{ ok: boolean; deletedAddressId: string }> {
    return this.traced("swiggy-food", "delete_address", { addressId }, () => {
      const store = getAddressStore();
      const idx = store.findIndex((a) => a.id === addressId);
      if (idx === -1) {
        throw new ExpectedBusinessError(`Address ${addressId} not found.`, 404);
      }
      store.splice(idx, 1);
      if (store.length > 0 && !store.some((a) => a.isDefault)) {
        store[0].isDefault = true;
      }
      return {
        result: { ok: true, deletedAddressId: addressId },
        summary: `Permanently deleted address ${addressId}`,
        resultPreview: { deletedAddressId: addressId }
      };
    });
  }

  async searchRestaurants(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
  }): Promise<RestaurantSummary[]> {
    return this.traced("swiggy-food", "search_restaurants", { query: params.query, addressId: params.addressId }, () => {
      const q = normalize(params.query);
      const tokens = q.split(" ").filter((t) => t.length >= 3);
      const matches = this.fixtures.foodRestaurants.filter((r) => {
        if (r.availabilityStatus !== "OPEN") return false;
        if (!q) return true;
        const haystack = normalize(
          `${r.name} ${r.cuisines.join(" ")} ${r.menu.map((m) => `${m.name} ${(m.tags ?? []).join(" ")}`).join(" ")}`
        );
        return tokens.some((t) => haystack.includes(t));
      });
      return {
        result: matches,
        summary: `Found ${matches.length} open restaurant(s) matching "${params.query}"`,
        resultPreview: { count: matches.length, names: matches.map((m) => m.name) }
      };
    });
  }

  async searchMenu(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    vegOnly?: boolean;
    restaurantId?: string;
    offset?: number;
  }): Promise<MenuItemSummary[]> {
    const page = await this.searchMenuPaginated(params);
    return page.items;
  }

  async searchMenuPaginated(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    vegOnly?: boolean;
    restaurantId?: string;
    offset?: number;
  }): Promise<SearchMenuPageResult> {
    const vegFlag = params.vegOnly ? 1 : 0;
    const offset = Math.max(0, params.offset ?? 0);
    const pageSize = 20;
    return this.traced(
      "swiggy-food",
      "search_menu",
      { query: params.query, vegFilter: vegFlag, addressId: params.addressId, offset },
      () => {
        const q = normalize(params.query);
        const tokens = q.split(" ").filter((t) => t.length >= 2);
        const allItems: MenuItemSummary[] = [];

        for (const rest of this.fixtures.foodRestaurants) {
          if (rest.availabilityStatus !== "OPEN") continue;
          if (params.restaurantId && rest.id !== params.restaurantId) continue;

          for (const item of rest.menu) {
            if (item.inStock !== 1) continue;
            if (params.vegOnly && !item.isVeg) continue;

            const haystack = normalize(`${item.name} ${(item.tags ?? []).join(" ")}`);
            const matched =
              tokens.length === 0 ||
              tokens.some((t) => haystack.includes(t)) ||
              haystack.includes(q);

            if (matched) {
              allItems.push({
                ...item,
                restaurantId: rest.id,
                restaurantName: rest.name
              });
            }
          }
        }

        const slice = allItems.slice(offset, offset + pageSize);
        const hasMore = offset + slice.length < allItems.length;
        const nextOffset = hasMore ? offset + slice.length : undefined;

        return {
          result: { items: slice, hasMore, nextOffset },
          summary: `Found ${slice.length}/${allItems.length} menu item(s) for "${params.query}" (veg=${vegFlag}, offset=${offset})`,
          resultPreview: { count: slice.length, total: allItems.length, hasMore }
        };
      }
    );
  }

  async getRestaurantMenu(params: {
    restaurantId: string;
    addressId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<RestaurantMenuResult> {
    return this.traced<RestaurantMenuResult>(
      "swiggy-food",
      "get_restaurant_menu",
      { restaurantId: params.restaurantId, addressId: params.addressId, page: params.page ?? 1 },
      () => {
        const rest = this.fixtures.foodRestaurants.find((r) => r.id === params.restaurantId);
        if (!rest) {
          return {
            result: { items: [], coupons: [], page: 1, hasMore: false },
            summary: `Restaurant ${params.restaurantId} not found`,
            resultPreview: { count: 0 }
          };
        }
        const items: MenuItemSummary[] = rest.menu.map((m) => ({
          ...m,
          restaurantId: rest.id,
          restaurantName: rest.name
        }));
        return {
          result: { items, coupons: rest.coupons, restaurant: rest, page: params.page ?? 1, hasMore: false },
          summary: `Loaded ${items.length} items & ${rest.coupons.length} coupons for ${rest.name}`,
          resultPreview: { restaurant: rest.name, itemsCount: items.length, coupons: rest.coupons.map((c) => c.code) }
        };
      }
    );
  }

  async probeLiveCart(params: Parameters<ISwiggyMcpProvider["probeLiveCart"]>[0]): Promise<ProbeLiveCartResult> {
    return this.cartLock.runExclusive(params.sessionId, async () => {
      const rest = this.fixtures.foodRestaurants.find((r) => r.id === params.restaurantId);
      const itemSubtotal = params.cartItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);

      // Step 1: update_food_cart
      await this.traced(
        "swiggy-food",
        "update_food_cart",
        {
          addressId: params.addressId,
          restaurantId: params.restaurantId,
          restaurantName: params.restaurantName,
          cartItems: params.cartItems.map((i) => ({ menu_item_id: i.menuItemId, quantity: i.quantity }))
        },
        () => ({
          result: { cartId: `sbx_cart_${params.restaurantId}` },
          summary: `Updated cart with ${params.cartItems.length} item(s) at ${params.restaurantName}`,
          resultPreview: { itemSubtotal }
        })
      );

      // Step 2: fetch_food_coupons
      const coupons = rest?.coupons ?? [];
      await this.traced(
        "swiggy-food",
        "fetch_food_coupons",
        { addressId: params.addressId, paymentMode: params.paymentMode },
        () => ({
          result: coupons,
          summary: `Fetched ${coupons.length} coupon(s) for ${params.restaurantName}`,
          resultPreview: { codes: coupons.map((c) => c.code) }
        })
      );

      const couponOpt = optimizeCoupons({
        itemSubtotal,
        coupons,
        studentRewardsVerified: params.studentRewardsVerified ?? true,
        paymentMode: params.paymentMode
      });

      const chosenCoupon =
        (params.preferredCouponCode
          ? coupons.find((c) => c.code === params.preferredCouponCode)
          : undefined) ?? couponOpt.bestCoupon;

      const appliedCoupon =
        chosenCoupon && "discountAmount" in chosenCoupon
          ? chosenCoupon
          : couponOpt.bestCoupon;

      // Step 3: apply_food_coupon (if eligible)
      if (appliedCoupon) {
        await this.traced(
          "swiggy-food",
          "apply_food_coupon",
          { couponCode: appliedCoupon.code, addressId: params.addressId },
          () => ({
            result: { applied: true, discount: appliedCoupon.discountAmount },
            summary: `Applied ${appliedCoupon.code} (-₹${appliedCoupon.discountAmount.toFixed(2)})`,
            resultPreview: { code: appliedCoupon.code, discountAmount: appliedCoupon.discountAmount }
          })
        );
      }

      // Step 4: get_food_cart
      const bill = calculateDeliveryBill({
        itemSubtotal,
        packagingFee: params.packagingFee ?? rest?.packagingFee,
        deliveryFeeBase: params.deliveryFeeBase ?? rest?.deliveryFeeBase,
        distanceKm: params.distanceKm ?? rest?.distanceKm,
        ecoSaverEnabled: params.ecoSaverEnabled ?? true,
        swiggyOneActive: params.swiggyOneActive ?? false,
        platformFee: config.defaultPlatformFee,
        ecoSaverDiscountAmount: config.defaultEcoSaverDiscount,
        couponDiscount: appliedCoupon?.discountAmount ?? 0
      });

      await this.traced(
        "swiggy-food",
        "get_food_cart",
        { addressId: params.addressId, restaurantName: params.restaurantName },
        () => ({
          result: bill,
          summary: `Authoritative sandbox cart total: ₹${bill.netPayable.toFixed(2)}`,
          resultPreview: { to_pay: bill.netPayable, totalTaxes: bill.totalTaxes }
        })
      );

      return {
        appliedCoupon,
        authoritativeBill: bill,
        rawCartId: `sbx_cart_${params.restaurantId}`,
        evaluatedCouponsCount: coupons.length
      };
    });
  }

  async getPaymentOptions(params: { addressId?: string }): Promise<PaymentOptionsResponse> {
    return this.traced(
      "swiggy-food",
      "get_payment_options",
      { addressId: params.addressId },
      () => ({
        result: {
          allMethods: [
            {
              id: "upi_qr",
              groupName: "UPI",
              displayName: "UPI Instant Pay / Scan QR",
              kind: "qr",
              paymentMethodParam: "UPI",
              generateUPIQR: true,
              enabled: true
            },
            {
              id: "cod",
              groupName: "COD",
              displayName: "Cash on Delivery",
              kind: "cod",
              paymentMethodParam: "Cash",
              enabled: true
            }
          ],
          codAvailable: true,
          swiggyMoneyAvailable: false,
          addressId: params.addressId,
          source: "SANDBOX"
        },
        summary: "Returned Sandbox payment methods (UPI, Cash)"
      })
    );
  }

  async placeFoodOrder(params: {
    addressId: string;
    paymentMethod: "Cash" | "UPI" | "SwiggyPay";
    intentApp?: string;
    generateUPIQR?: boolean;
    expectedTotal: number;
  }): Promise<{ orderId: string; status: string }> {
    if (params.expectedTotal > 1000) {
      throw new ExpectedBusinessError(
        `Builders Club safety cap exceeded: ₹${params.expectedTotal.toFixed(2)} > ₹1,000 limit.`,
        400
      );
    }

    return this.traced(
      "swiggy-food",
      "place_food_order",
      { addressId: params.addressId, paymentMethod: params.paymentMethod, expectedTotal: params.expectedTotal },
      () => {
        const orderId = `SBX_ORD_${Date.now().toString().slice(-6)}`;
        const order: FoodOrderSummary = {
          orderId,
          restaurantId: "sbx_store",
          restaurantName: "Sandbox Verified Store",
          orderTotal: `₹${params.expectedTotal.toFixed(2)}`,
          orderStatus: "CONFIRMED_SANDBOX",
          orderType: "FOOD",
          orderedItems: "Verified TruePrice cart",
          orderedTime: new Date().toISOString(),
          isActiveOrder: true
        };
        sandboxOrdersStore.unshift(order);
        return {
          result: { orderId, status: "CONFIRMED_SANDBOX" },
          summary: `Simulated Sandbox Order ${orderId} confirmed (₹${params.expectedTotal.toFixed(2)})`,
          resultPreview: { orderId, status: "CONFIRMED_SANDBOX" }
        };
      }
    );
  }

  async getFoodOrders(params: {
    addressId: string;
    activeOnly?: boolean;
    orderCount?: number;
  }): Promise<{ orders: FoodOrderSummary[]; statusMessage?: string }> {
    return this.traced(
      "swiggy-food",
      "get_food_orders",
      { addressId: params.addressId, activeOnly: params.activeOnly, orderCount: params.orderCount ?? 5 },
      () => {
        const filtered = params.activeOnly
          ? sandboxOrdersStore.filter((o) => o.isActiveOrder)
          : sandboxOrdersStore;
        const orders = filtered.slice(0, Math.min(15, params.orderCount ?? 5));
        return {
          result: { orders, statusMessage: `${orders.length} sandbox order(s)` },
          summary: `Returned ${orders.length} recent sandbox order(s)`
        };
      }
    );
  }

  async searchDineout(params: { query: string; lat: number; lng: number }): Promise<DineoutVenueSummary[]> {
    return this.traced(
      "swiggy-dineout",
      "search_restaurants_dineout",
      { query: params.query, latitude: params.lat, longitude: params.lng },
      () => {
        const q = normalize(params.query);
        const tokens = q.split(" ").filter((t) => t.length >= 3);
        const venues = this.fixtures.dineoutVenues.filter((v) => {
          if (!q) return true;
          const haystack = normalize(
            `${v.name} ${v.cuisines.join(" ")} ${v.menuItems.map((m) => `${m.name} ${(m.tags ?? []).join(" ")}`).join(" ")}`
          );
          return tokens.some((t) => haystack.includes(t));
        });
        return {
          result: venues,
          summary: `Found ${venues.length} Dineout venue(s) near (${params.lat.toFixed(3)}, ${params.lng.toFixed(3)})`,
          resultPreview: { count: venues.length, names: venues.map((v) => v.name) }
        };
      }
    );
  }

  async getDineoutDetails(params: {
    restaurantId: string;
    lat: number;
    lng: number;
  }): Promise<DineoutVenueDetail> {
    return this.traced(
      "swiggy-dineout",
      "get_restaurant_details",
      { restaurantId: params.restaurantId, latitude: params.lat, longitude: params.lng },
      () => {
        const venue = this.fixtures.dineoutVenues.find((v) => v.id === params.restaurantId);
        if (!venue) {
          throw new ExpectedBusinessError(`Dineout venue ${params.restaurantId} not found.`, 404);
        }
        const detail: DineoutVenueDetail = {
          ...venue,
          address: `${venue.locality}, ${venue.area ?? "Rajpura"}`,
          timings: "11:00 AM – 11:30 PM",
          amenities: ["Student Friendly", "Free Wi-Fi", "Instant Dineout Pay"]
        };
        return {
          result: detail,
          summary: `Loaded details for ${venue.name}`,
          resultPreview: { name: venue.name, rating: venue.rating }
        };
      }
    );
  }

  async getDineoutSlots(params: {
    restaurantId: string;
    lat: number;
    lng: number;
  }): Promise<DineoutSlot[]> {
    return this.traced(
      "swiggy-dineout",
      "get_available_slots",
      { restaurantId: params.restaurantId, latitude: params.lat, longitude: params.lng },
      () => {
        const venue = this.fixtures.dineoutVenues.find((v) => v.id === params.restaurantId);
        const slots = (venue?.slots ?? []).filter((s) => s.availableInventory > 0 && s.isFree);
        return {
          result: slots,
          summary: `Found ${slots.length} free Dineout slot(s)`,
          resultPreview: { slots: slots.map((s) => s.displayTime) }
        };
      }
    );
  }

  async bookDineoutTable(params: {
    restaurantId: string;
    slotId: string;
    itemId: string;
    reservationTime: string;
    guestCount: number;
    lat: number;
    lng: number;
  }): Promise<{ orderId: string; status: string }> {
    return this.traced(
      "swiggy-dineout",
      "book_table",
      {
        restaurantId: params.restaurantId,
        slotId: params.slotId,
        reservationTime: params.reservationTime,
        guestCount: params.guestCount
      },
      () => {
        const orderId = `SBX_DINE_${Date.now().toString().slice(-6)}`;
        return {
          result: { orderId, status: "BOOKED_SANDBOX" },
          summary: `Reserved table (${params.guestCount} guests at ${params.reservationTime})`,
          resultPreview: { orderId, status: "BOOKED_SANDBOX" }
        };
      }
    );
  }
}
