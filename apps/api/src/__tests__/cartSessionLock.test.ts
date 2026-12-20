import { describe, expect, it } from "vitest";
import { CartSessionLock } from "../mcp/cartSessionLock.js";

describe("CartSessionLock", () => {
  it("serializes concurrent probeLiveCart calls for the same sessionId without interleaving update_food_cart and get_food_cart", async () => {
    const lock = new CartSessionLock();
    const events: string[] = [];

    const simulateProbe = (restaurantName: string, delayMs: number) =>
      lock.runExclusive("session_abc", async () => {
        events.push(`${restaurantName}:update_food_cart`);
        await new Promise((r) => setTimeout(r, delayMs));
        events.push(`${restaurantName}:fetch_food_coupons`);
        await new Promise((r) => setTimeout(r, delayMs));
        events.push(`${restaurantName}:get_food_cart`);
      });

    await Promise.all([
      simulateProbe("OvenStory", 25),
      simulateProbe("LaPinoz", 10),
      simulateProbe("Dominos", 15)
    ]);

    expect(events).toEqual([
      "OvenStory:update_food_cart",
      "OvenStory:fetch_food_coupons",
      "OvenStory:get_food_cart",
      "LaPinoz:update_food_cart",
      "LaPinoz:fetch_food_coupons",
      "LaPinoz:get_food_cart",
      "Dominos:update_food_cart",
      "Dominos:fetch_food_coupons",
      "Dominos:get_food_cart"
    ]);
  });
});
