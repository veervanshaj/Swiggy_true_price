import type {
  AddressListResponse,
  AppliedCouponInfo,
  BillBreakdown,
  CartLineItem,
  CartValidAddonGroup,
  CouponDefinition,
  CreateAddressInput,
  CreateAddressResponse,
  DataSourceMode,
  DineoutSlot,
  DineoutVenueDetail,
  DineoutVenueSummary,
  FoodOrderSummary,
  MenuItemSummary,
  PaymentMode,
  PaymentOptionsResponse,
  RestaurantSummary
} from "@swiggy-trueprice/shared";

export class ExpectedBusinessError extends Error {
  public readonly statusCode: number;
  public readonly reportId?: string;
  public readonly reportHint?: string;

  constructor(message: string, statusCode = 422, reportId?: string, reportHint?: string) {
    super(message);
    this.name = "ExpectedBusinessError";
    this.statusCode = statusCode;
    this.reportId = reportId;
    this.reportHint = reportHint;
  }
}

export class AuthRequiredError extends Error {
  public readonly statusCode = 401;
  public readonly code = "AUTH_REQUIRED";

  constructor(message = "Swiggy OAuth session required or expired.") {
    super(message);
    this.name = "AuthRequiredError";
  }
}

export class RateLimitError extends Error {
  public readonly statusCode = 429;
  public readonly code = "RATE_LIMITED";
  public readonly retryAfterSeconds?: number;

  constructor(
    message = "Swiggy Live MCP gateway returned HTTP 429 (Too Many Requests).",
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ProbeLiveCartResult {
  appliedCoupon: AppliedCouponInfo | null;
  authoritativeBill: BillBreakdown;
  rawCartId?: string;
  evaluatedCouponsCount?: number;
  modifierIssue?: string;
  validAddons?: CartValidAddonGroup[];
}

export interface SearchMenuPageResult {
  items: MenuItemSummary[];
  hasMore: boolean;
  nextOffset?: number;
}

export interface RestaurantMenuResult {
  items: MenuItemSummary[];
  coupons: CouponDefinition[];
  restaurant?: RestaurantSummary;
  page?: number;
  hasMore?: boolean;
}

export interface ISwiggyMcpProvider {
  readonly mode: DataSourceMode;

  getAddresses(page?: number): Promise<AddressListResponse>;
  createAddress(input: CreateAddressInput): Promise<CreateAddressResponse>;
  deleteAddress(addressId: string): Promise<{ ok: boolean; deletedAddressId: string }>;

  searchRestaurants(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    offset?: number;
  }): Promise<RestaurantSummary[]>;

  searchMenu(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    vegOnly?: boolean;
    restaurantId?: string;
    offset?: number;
  }): Promise<MenuItemSummary[]>;

  searchMenuPaginated?(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    vegOnly?: boolean;
    restaurantId?: string;
    offset?: number;
  }): Promise<SearchMenuPageResult>;

  getRestaurantMenu(params: {
    restaurantId: string;
    addressId?: string;
    lat?: number;
    lng?: number;
    page?: number;
    pageSize?: number;
  }): Promise<RestaurantMenuResult>;

  probeLiveCart(params: {
    sessionId: string;
    addressId: string;
    restaurantId: string;
    restaurantName: string;
    cartItems: CartLineItem[];
    paymentMode: PaymentMode;
    preferredCouponCode?: string;
    studentRewardsVerified?: boolean;
    ecoSaverEnabled?: boolean;
    swiggyOneActive?: boolean;
    distanceKm?: number;
    packagingFee?: number;
    deliveryFeeBase?: number;
  }): Promise<ProbeLiveCartResult>;

  getPaymentOptions(params: { addressId?: string }): Promise<PaymentOptionsResponse>;

  placeFoodOrder(params: {
    addressId: string;
    paymentMethod: "Cash" | "UPI" | "SwiggyPay";
    intentApp?: string;
    generateUPIQR?: boolean;
    expectedTotal: number;
  }): Promise<{ orderId: string; status: string }>;

  getFoodOrders(params: {
    addressId: string;
    activeOnly?: boolean;
    orderCount?: number;
  }): Promise<{ orders: FoodOrderSummary[]; statusMessage?: string }>;

  searchDineout(params: {
    query: string;
    lat: number;
    lng: number;
  }): Promise<DineoutVenueSummary[]>;

  getDineoutDetails(params: {
    restaurantId: string;
    lat: number;
    lng: number;
  }): Promise<DineoutVenueDetail>;

  getDineoutSlots(params: {
    restaurantId: string;
    lat: number;
    lng: number;
  }): Promise<DineoutSlot[]>;

  bookDineoutTable(params: {
    restaurantId: string;
    slotId: string;
    itemId: string;
    reservationTime: string;
    guestCount: number;
    lat: number;
    lng: number;
  }): Promise<{ orderId: string; status: string }>;
}
