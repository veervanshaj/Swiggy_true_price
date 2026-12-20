import type { BillBreakdown } from "../types.js";

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round1(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export function estimatePackagingFee(itemSubtotal: number): number {
  if (itemSubtotal <= 0) return 0;
  return Math.min(25, Math.max(8, Math.round(itemSubtotal * 0.06)));
}

export function estimateDeliveryFeeBase(distanceKm: number): number {
  if (distanceKm <= 2.0) return 22;
  if (distanceKm <= 3.5) return 29;
  if (distanceKm <= 5.0) return 39;
  return 49;
}

export interface CalculateBillInput {
  itemSubtotal: number;
  packagingFee?: number;
  deliveryFeeBase?: number;
  distanceKm?: number;
  ecoSaverEnabled: boolean;
  swiggyOneActive: boolean;
  swiggyOneMinOrder?: number;
  ecoSaverDiscountAmount?: number;
  platformFee?: number;
  couponDiscount: number;
  studentExtraDiscount?: number;
}

export function calculateDeliveryBill(input: CalculateBillInput): BillBreakdown {
  const itemSubtotal = round2(Math.max(0, input.itemSubtotal));
  const packagingFee = round2(
    input.packagingFee !== undefined ? Math.max(0, input.packagingFee) : estimatePackagingFee(itemSubtotal)
  );
  const deliveryFeeBase = round2(
    input.deliveryFeeBase !== undefined
      ? Math.max(0, input.deliveryFeeBase)
      : estimateDeliveryFeeBase(input.distanceKm ?? 2.0)
  );
  const platformFee = round2(input.platformFee ?? 10);
  const swiggyOneMov = input.swiggyOneMinOrder ?? 149;
  const swiggyOneEligible = input.swiggyOneActive && itemSubtotal >= swiggyOneMov;

  const ecoSaverDiscount =
    !swiggyOneEligible && input.ecoSaverEnabled
      ? round2(Math.min(deliveryFeeBase, input.ecoSaverDiscountAmount ?? 10))
      : 0;

  const swiggyOneWaiver = swiggyOneEligible ? deliveryFeeBase : 0;

  const netDeliveryFee = swiggyOneEligible
    ? 0
    : round2(Math.max(0, deliveryFeeBase - ecoSaverDiscount));

  const couponDiscount = round2(Math.max(0, input.couponDiscount));
  const studentExtraDiscount = round2(Math.max(0, input.studentExtraDiscount ?? 0));
  const totalFoodDiscount = round2(Math.min(itemSubtotal, couponDiscount + studentExtraDiscount));

  const discountedItems = round2(Math.max(0, itemSubtotal - totalFoodDiscount));

  const foodGst = round2((discountedItems + packagingFee) * 0.05);
  const platformGst = round2(platformFee * 0.18);
  const deliveryGst = round2(netDeliveryFee * 0.18);
  const totalTaxes = round2(foodGst + platformGst + deliveryGst);

  const netPayable = round2(
    discountedItems + packagingFee + netDeliveryFee + platformFee + totalTaxes
  );

  const grossFoodGst = round2((itemSubtotal + packagingFee) * 0.05);
  const grossServiceGst = round2((deliveryFeeBase + platformFee) * 0.18);
  const grossWithoutDiscounts = round2(
    itemSubtotal + packagingFee + deliveryFeeBase + platformFee + grossFoodGst + grossServiceGst
  );

  const effectiveSavings = round2(Math.max(0, grossWithoutDiscounts - netPayable));
  const savingsPercent = round1((effectiveSavings / Math.max(1, grossWithoutDiscounts)) * 100);

  return {
    itemSubtotal,
    packagingFee,
    deliveryFeeBase,
    ecoSaverDiscount,
    swiggyOneWaiver,
    netDeliveryFee,
    platformFee,
    couponDiscount,
    studentExtraDiscount,
    foodGst,
    platformGst,
    deliveryGst,
    totalTaxes,
    grossWithoutDiscounts,
    netPayable,
    effectiveSavings,
    savingsPercent
  };
}
