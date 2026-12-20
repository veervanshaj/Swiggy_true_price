import { z } from "zod";

export const DietaryFilterSchema = z.enum(["VEG", "NON_VEG", "ANY"]);
export const PaymentModeSchema = z.enum(["UPI", "COD"]);
export const DataSourceModeSchema = z.enum(["SANDBOX", "LIVE_MCP"]);
export const WeatherConditionSchema = z.enum(["CLEAR", "RAINY", "LATE_NIGHT"]);
export const SwiggyAddressCategorySchema = z.enum([
  "HOME",
  "WORK",
  "OFFICE",
  "FRIENDS_AND_FAMILY",
  "OTHER"
]);

export const DishIntentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  keywords: z.array(z.string().min(1)).min(1),
  quantity: z.number().int().min(1).max(10).default(1),
  role: z.enum(["main", "side", "beverage", "dessert", "any"]).default("any"),
  requiresNonVeg: z.boolean().optional()
});

export const ParsedBudgetIntentSchema = z.object({
  rawQuery: z.string(),
  items: z.array(DishIntentSchema).min(1).max(6),
  budgetCapInr: z.number().min(20).max(5000),
  dietary: DietaryFilterSchema,
  fulfillmentPreference: z.enum(["BOTH", "DELIVERY", "DINEOUT"]).default("BOTH"),
  parserUsed: z.enum(["GEMINI_LLM", "DETERMINISTIC_RULES"]),
  confidence: z.number().min(0).max(1)
});

export const UserContextSchema = z.object({
  campusId: z.string().default("chitkara-pb"),
  label: z.string().default("Chitkara University Gate 1, Rajpura"),
  addressId: z.string().optional(),
  latitude: z.number().min(-90).max(90).default(30.5161),
  longitude: z.number().min(-180).max(180).default(76.6598),
  studentRewardsVerified: z.boolean().default(true),
  swiggyOneActive: z.boolean().default(false),
  ecoSaverEnabled: z.boolean().default(true),
  paymentMode: PaymentModeSchema.default("UPI"),
  weatherCondition: WeatherConditionSchema.default("CLEAR"),
  mode: DataSourceModeSchema.default("SANDBOX"),
  autoVerifyTopN: z.number().int().min(0).max(3).default(0),
  fulfillmentPreference: z.enum(["BOTH", "DELIVERY", "DINEOUT"]).optional()
});

export const CreateAddressInputSchema = z.object({
  fullAddress: z.string().min(5, "Please enter a complete street/hostel address"),
  addressLine: z.string().min(3),
  addressLine2: z.string().optional(),
  locality: z.string().min(2),
  city: z.string().min(2),
  postalCode: z.string().regex(/^\d{5,6}$/, "Postal code must be 5–6 digits"),
  addressCategory: SwiggyAddressCategorySchema,
  addressTag: z.string().optional(),
  userName: z.string().min(2),
  userPhone: z.string().min(10).max(15),
  receiverName: z.string().optional(),
  receiverPhone: z.string().optional()
  // Latitude/longitude intentionally omitted — Swiggy geocodes server-side
});

export const SearchRequestSchema = z.object({
  query: z.string().min(1),
  context: UserContextSchema,
  intentOverride: ParsedBudgetIntentSchema.partial().optional()
});

export const CartAddonSelectionSchema = z.object({
  groupId: z.string(),
  choiceId: z.string(),
  name: z.string(),
  price: z.number().nonnegative()
});

export const CartVariantV2SelectionSchema = z.object({
  groupId: z.string().min(1),
  variationId: z.string().min(1),
  name: z.string().optional(),
  price: z.number().nonnegative().optional()
});

export const CartLineItemSchema = z.object({
  menuItemId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().min(1),
  unitPrice: z.number().nonnegative(),
  isVeg: z.boolean(),
  itemRating: z.number().optional(),
  variationId: z.string().optional(),
  variationGroupId: z.string().optional(),
  variationLabel: z.string().optional(),
  variantsV2: z.array(CartVariantV2SelectionSchema).optional(),
  addonIds: z.array(CartAddonSelectionSchema).optional(),
  hasVariants: z.boolean().optional(),
  hasAddons: z.boolean().optional(),
  priceModel: z.enum(["additive", "combination"]).optional(),
  matchedIntentIds: z.array(z.string()),
  isComboSku: z.boolean()
});

export const CartLoadRequestSchema = z.object({
  cartCandidateId: z.string().min(1),
  restaurantId: z.string().min(1),
  restaurantName: z.string().min(1),
  items: z.array(CartLineItemSchema).min(1),
  couponCode: z.string().nullable().optional(),
  estimatedNetPayable: z.number().nonnegative().optional(),
  distanceKm: z.number().nonnegative().optional(),
  packagingFee: z.number().nonnegative().optional(),
  deliveryFeeBase: z.number().nonnegative().optional(),
  context: UserContextSchema
});

export const OrderConfirmRequestSchema = z.object({
  addressId: z.string().min(1),
  paymentMethod: z.enum(["Cash", "UPI", "SwiggyPay"]),
  intentApp: z.string().optional(),
  generateUPIQR: z.boolean().optional(),
  expectedTotal: z.number().positive(),
  userConfirmed: z.literal(true, {
    errorMap: () => ({ message: "Explicit user confirmation is required before placing an order." })
  }),
  context: UserContextSchema
});

export const DineoutBookRequestSchema = z.object({
  restaurantId: z.string().min(1),
  restaurantName: z.string().min(1),
  slotId: z.string().min(1),
  itemId: z.string().min(1),
  reservationTime: z.string().min(1),
  guestCount: z.number().int().min(1).max(12),
  latitude: z.number(),
  longitude: z.number(),
  userConfirmed: z.literal(true, {
    errorMap: () => ({ message: "Explicit user confirmation is required before booking a table." })
  }),
  mode: DataSourceModeSchema
});

export const DeleteAddressRequestSchema = z.object({
  mode: DataSourceModeSchema,
  userConfirmed: z.literal(true, {
    errorMap: () => ({ message: "Explicit user confirmation is required to delete an address." })
  })
});
