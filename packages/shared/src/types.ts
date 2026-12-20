export type DietaryFilter = "VEG" | "NON_VEG" | "ANY";
export type PaymentMode = "UPI" | "COD";
export type DataSourceMode = "SANDBOX" | "LIVE_MCP";
export type PricingVerificationStatus = "LIVE_CART_VERIFIED" | "TRUEPRICE_ESTIMATED";
export type WeatherCondition = "CLEAR" | "RAINY" | "LATE_NIGHT";

export interface DishIntent {
  id: string;
  label: string;           // e.g. "pizza"
  keywords: string[];      // e.g. ["pizza", "margherita", "cheese pizza"]
  quantity: number;        // default 1
  role: "main" | "side" | "beverage" | "dessert" | "any";
  requiresNonVeg?: boolean; // true for explicit non-veg dishes like "chicken biryani"
}

export interface ParsedBudgetIntent {
  rawQuery: string;
  items: DishIntent[];
  budgetCapInr: number;
  dietary: DietaryFilter;
  fulfillmentPreference: "BOTH" | "DELIVERY" | "DINEOUT";
  parserUsed: "GEMINI_LLM" | "DETERMINISTIC_RULES";
  confidence: number;      // 0..1
}

export type SwiggyAddressCategory =
  | "HOME"
  | "WORK"
  | "OFFICE"
  | "FRIENDS_AND_FAMILY"
  | "OTHER";

export interface AddressSummary {
  id: string;                  // Exact Swiggy addressId (pass to Food MCP tools)
  addressLine: string;
  phoneNumber?: string;
  addressCategory?: SwiggyAddressCategory;
  addressTag?: string;
}

export interface AddressListResponse {
  addresses: AddressSummary[];
  defaultAddressId: string | null; // From Swiggy resolution.defaultAddressId
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  source: DataSourceMode;
}

export interface CreateAddressInput {
  fullAddress: string;
  addressLine: string;
  addressLine2?: string;
  locality: string;
  city: string;
  postalCode: string;
  addressCategory: SwiggyAddressCategory;
  addressTag?: string;
  userName: string;
  userPhone: string;
  receiverName?: string;       // Only when delivering to someone else
  receiverPhone?: string;
  // Omit latitude/longitude unless explicitly volunteered; Swiggy geocodes server-side
  latitude?: number;
  longitude?: number;
}

export interface CreateAddressResponse {
  addressId: string;           // Hand directly to Food search/cart tools without re-calling get_addresses
  address: AddressSummary;
  source: DataSourceMode;
}

export interface UserContext {
  campusId: string;
  label: string;           // e.g. "Chitkara University Gate 1"
  addressId?: string;      // Live Swiggy MCP addressId
  latitude: number;
  longitude: number;
  studentRewardsVerified: boolean;
  swiggyOneActive: boolean;
  ecoSaverEnabled: boolean;
  paymentMode: PaymentMode;
  weatherCondition: WeatherCondition;
  mode: DataSourceMode;
  autoVerifyTopN: number;  // 0, 1, or 2 in LIVE_MCP mode
  fulfillmentPreference?: "BOTH" | "DELIVERY" | "DINEOUT";
}

export interface CartAddonSelection {
  groupId: string;
  choiceId: string;
  name: string;
  price: number;
}

export interface CartVariantV2Selection {
  groupId: string;
  variationId: string;
  name?: string;
  price?: number;
}

export interface CartValidAddonGroup {
  groupId: string;
  name: string;
  minAddons?: number;
  maxAddons?: number;
  choices: Array<{ id: string; name: string; price: number }>;
}

export interface CartLineItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  isVeg: boolean;
  itemRating?: number;
  variationId?: string;
  variationGroupId?: string;
  variationLabel?: string;
  variantsV2?: CartVariantV2Selection[];
  addonIds?: CartAddonSelection[];
  hasVariants?: boolean;
  hasAddons?: boolean;
  priceModel?: "additive" | "combination";
  matchedIntentIds: string[]; // supports single combo matching ["intent_1", "intent_2"]
  isComboSku: boolean;
}

export interface CouponDefinition {
  code: string;
  title: string;
  type: "FLAT" | "PERCENT";
  flatAmount?: number;
  percent?: number;
  maxDiscountCap?: number;
  minOrderValue: number;
  applicable: boolean;
  source: "RESTAURANT" | "STUDENT_REWARDS" | "PAYMENT_PROMO";
  paymentConstraint: "ANY" | "UPI_ONLY" | "COD_ALLOWED";
  stackable?: boolean;
}

export interface AppliedCouponInfo {
  code: string;
  title: string;
  discountAmount: number;
  minOrderValue: number;
  source: "RESTAURANT" | "STUDENT_REWARDS" | "PAYMENT_PROMO";
  paymentConstraint: "ANY" | "UPI_ONLY" | "COD_ALLOWED";
}

export interface BillBreakdown {
  itemSubtotal: number;
  packagingFee: number;
  deliveryFeeBase: number;
  ecoSaverDiscount: number;
  swiggyOneWaiver: number;
  netDeliveryFee: number;
  platformFee: number;
  couponDiscount: number;
  studentExtraDiscount: number;
  foodGst: number;
  platformGst: number;
  deliveryGst: number;
  totalTaxes: number;
  grossWithoutDiscounts: number;
  netPayable: number;
  effectiveSavings: number;
  savingsPercent: number;
}

export interface ScoreBreakdown {
  bayesianRating: number;
  qualityScore: number;           // 0..100 (weight 50%)
  budgetUtilizationScore: number; // 0..100 (weight 30%)
  discountEfficiencyScore: number;// 0..100 (weight 20%)
  compositeScore: number;         // 0..100 final rank key
  explanationTags: string[];      // e.g. ["Top Rated 4.4★", "97% Budget Fit", "Saves ₹85"]
}

export type SortMode = "CHEAP_TO_MAX" | "SMART_RANK" | "MAX_NEAR_CAP";
export type StoreCountFilter = "ALL" | "SINGLE_STORE" | "MULTI_STORE";
export type PriceTierLabel = "LOWEST_COST" | "MID_RANGE" | "NEAR_BUDGET_MAX";

export interface CartLeg {
  legIndex: number;
  restaurantId: string;
  restaurantName: string;
  cuisines: string[];
  locality: string;
  distanceKm: number;
  etaMins: number;
  restaurantRating: number;
  ratingCount: number;
  bayesianRating: number;
  is99StoreMatch: boolean;
  items: CartLineItem[];
  appliedCoupon: AppliedCouponInfo | null;
  availableCouponsEvaluated: number;
  bill: BillBreakdown;
  pricingStatus: PricingVerificationStatus;
  exceedsSafetyCap: boolean; // true if leg bill.netPayable > 1000
}

export interface RankedCartResult {
  cartCandidateId: string;
  rank: number;
  isSplitCart: boolean;
  legs: CartLeg[];
  priceTier?: PriceTierLabel;
  restaurantId: string;
  restaurantName: string;
  cuisines: string[];
  locality: string;
  distanceKm: number;
  etaMins: number;
  restaurantRating: number;
  ratingCount: number;
  is99StoreMatch: boolean;
  items: CartLineItem[];
  appliedCoupon: AppliedCouponInfo | null;
  availableCouponsEvaluated: number;
  bill: BillBreakdown;
  score: ScoreBreakdown;
  pricingStatus: PricingVerificationStatus;
  priceLockExpiresAt: string; // ISO timestamp (+5 mins)
  rescueHint?: string;        // populated for near-misses (e.g. "Switch to Swiggy One to hit ₹192.40")
  swOneRescuedTotal?: number; // populated when Swiggy One brings near-miss under cap
}

export interface DineoutComparisonCard {
  restaurantId: string;
  restaurantName: string;
  locality: string;
  distanceKm: number;
  walkTimeMins: number;
  rating: number;
  ratingCount: number;
  cuisines: string[];
  comparisonMode?: "DISH_MATCH" | "LIVE_OFFER_ESTIMATE";
  costForTwo?: string;
  availableDeals?: string[];
  matchedDishes: Array<{ name: string; price: number }>;
  dineoutOfferTitle: string;     // e.g. "25% Off Total Bill (Dineout + Student Rewards)"
  estimatedBaseTotal: number;
  estimatedDiscount: number;
  estimatedGst: number;
  estimatedNetPayable: number;
  savingsVsBestDelivery: number; // positive if cheaper than Rank #1 delivery
  ratingDeltaVsBestDelivery: number;
  triggerReason: "LOWER_PRICE" | "HIGHER_QUALITY" | "BOTH";
  nextAvailableSlot?: {
    slotId: string;
    itemId: string;
    displayTime: string;
    reservationTime: string;
    isFree: boolean;
  };
  directionsUrl: string;
}

export interface PaymentMethodOption {
  id: string;
  groupName: string;
  displayName: string;
  kind?: "intent" | "qr" | "cod" | "wallet";
  paymentMethodParam: "UPI" | "Cash" | "SwiggyPay";
  intentApp?: string;
  generateUPIQR?: boolean;
  iconUrl?: string;
  enabled: boolean;
}

export interface PaymentOptionsResponse {
  allMethods: PaymentMethodOption[];
  codAvailable: boolean;
  swiggyMoneyAvailable: boolean;
  paymentAmount?: string | null;
  addressId?: string;
  source: DataSourceMode;
}

export interface FoodOrderSummary {
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantAreaName?: string;
  orderTotal: string;
  orderStatus: string;
  orderDeliveryStatus?: string;
  orderType: string;
  orderedItems: string;
  orderedTime: string;
  isActiveOrder: boolean;
}

export interface McpTraceEvent {
  id: string;
  timestamp: string;
  server: "swiggy-food" | "swiggy-dineout" | "trueprice-engine";
  toolName: string;
  mode: DataSourceMode;
  durationMs: number;
  status: "OK" | "ERROR" | "CACHED";
  summary: string;
  argsPreview: Record<string, unknown>;
  resultPreview?: Record<string, unknown>;
}

export interface TruePriceSearchResponse {
  requestId: string;
  computedAt: string;
  priceLockExpiresAt: string;
  intent: ParsedBudgetIntent;
  results: RankedCartResult[];
  nearMisses: RankedCartResult[];
  dineoutComparison: DineoutComparisonCard | null;
  dineoutSkippedReason?: string;
  mcpTrace: McpTraceEvent[];
  meta: {
    totalRestaurantsScanned: number;
    totalCartPairsEvaluated: number;
    rejectedOverBudgetCount: number;
    totalDurationMs: number;
    mode: DataSourceMode;
    suggestedBudgetBumpInr?: number;
    bestSmartPickCartId?: string;
    singleStoreCount?: number;
    multiStoreCount?: number;
    unmatchedIntentLabels?: string[];
  };
}

export type SearchStepId =
  | "INTENT_PARSED"
  | "DISCOVERING_MENUS"
  | "PAIRING_CARTS"
  | "OPTIMIZING_COUPONS"
  | "CHECKING_DINEOUT"
  | "RANKING_COMPLETE";

export interface SearchStreamStepEvent {
  step: SearchStepId;
  label: string;
  detail: string;
  durationMs?: number;
}

// Provider data types used by both Sandbox and Live Swiggy MCP adapters
export interface RestaurantSummary {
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
  coupons?: CouponDefinition[];
}

export interface MenuItemVariation {
  variationId: string;
  groupId?: string;
  label: string;
  price: number;
  isDefault?: boolean;
  inStock?: number;
}

export interface VariantV2Option {
  id: string;
  name: string;
  price?: number;
  inStock?: number;
  isDefault?: boolean;
  dependsOn?: { groupId: string; variationId: string };
}

export interface VariantV2Group {
  groupId: string;
  name: string;
  variations: VariantV2Option[];
}

export interface MenuAddonGroup {
  groupId: string;
  groupName: string;
  minAddons?: number;
  maxAddons?: number;
  maxFreeAddons?: number;
  choices: Array<{ choiceId: string; name: string; price: number }>;
}

export interface MenuItemSummary {
  menuItemId: string;
  restaurantId: string;
  restaurantName?: string;
  name: string;
  price: number;
  isVeg: boolean;
  inStock: number;
  itemRating?: number;
  isComboSku?: boolean;
  tags?: string[];
  hasVariants?: boolean;
  hasAddons?: boolean;
  priceModel?: "additive" | "combination";
  variations?: MenuItemVariation[];
  variantsV2?: VariantV2Group[];
  addons?: MenuAddonGroup[];
}

export interface DineoutDishItem {
  name: string;
  price: number;
  isVeg: boolean;
  tags?: string[];
}

export interface DineoutSlot {
  slotId: string;
  itemId: string;
  displayTime: string;
  reservationTime: string;
  isFree: boolean;
  availableInventory: number;
  dealTitle?: string;
  discountPercentage?: number;
}

export interface DineoutVenueSummary {
  id: string;
  name: string;
  locality: string;
  area?: string;
  distanceKm: number;
  walkTimeMins: number;
  rating: number;
  ratingCount: number;
  cuisines: string[];
  costForTwo: string;
  offerTitle: string;
  discountPercent?: number;
  availableDeals?: string[];
  menuItems: DineoutDishItem[];
  slots: DineoutSlot[];
}

export interface DineoutVenueDetail extends DineoutVenueSummary {
  address?: string;
  timings?: string;
  amenities?: string[];
}
