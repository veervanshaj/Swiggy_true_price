import { describe, expect, it } from "vitest";
import { calculateDeliveryBill } from "../engine/billCalculator.js";

describe("BillCalculator", () => {
  it("calculates OvenStory flagship cart exactly to ₹194.87", () => {
    const bill = calculateDeliveryBill({
      itemSubtotal: 208,
      packagingFee: 15,
      deliveryFeeBase: 29,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      platformFee: 10,
      couponDiscount: 70
    });

    expect(bill.netDeliveryFee).toBe(19);
    expect(bill.foodGst).toBe(7.65);
    expect(bill.platformGst).toBe(1.8);
    expect(bill.deliveryGst).toBe(3.42);
    expect(bill.totalTaxes).toBe(12.87);
    expect(bill.netPayable).toBe(194.87);
    expect(bill.grossWithoutDiscounts).toBe(280.17);
    expect(bill.effectiveSavings).toBe(85.3);
  });

  it("waives delivery fee and delivery GST completely when Swiggy One applies", () => {
    const withoutSwiggyOne = calculateDeliveryBill({
      itemSubtotal: 238,
      packagingFee: 14,
      deliveryFeeBase: 29,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      platformFee: 10,
      couponDiscount: 80
    });
    expect(withoutSwiggyOne.netPayable).toBe(214.82);

    const withSwiggyOne = calculateDeliveryBill({
      itemSubtotal: 238,
      packagingFee: 14,
      deliveryFeeBase: 29,
      ecoSaverEnabled: true,
      swiggyOneActive: true,
      platformFee: 10,
      couponDiscount: 80
    });
    expect(withSwiggyOne.netDeliveryFee).toBe(0);
    expect(withSwiggyOne.deliveryGst).toBe(0);
    expect(withSwiggyOne.netPayable).toBe(192.4);
  });

  it("never allows negative taxable food or negative delivery fee when coupon exceeds subtotal", () => {
    const bill = calculateDeliveryBill({
      itemSubtotal: 80,
      packagingFee: 8,
      deliveryFeeBase: 10,
      ecoSaverEnabled: true,
      swiggyOneActive: false,
      platformFee: 10,
      couponDiscount: 150
    });

    expect(bill.netDeliveryFee).toBe(0);
    expect(bill.foodGst).toBe(0.4); // 5% of packaging ₹8
    expect(bill.netPayable).toBeGreaterThan(0);
  });
});
