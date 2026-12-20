import { describe, expect, it } from "vitest";
import { matchScoreForIntent } from "../engine/cartPairer.js";
import { parseBudgetIntentDeterministically } from "../engine/deterministicIntentParser.js";

describe("DeterministicIntentParser", () => {
  it("parses all 5 campus demo prompts accurately", () => {
    const p1 = parseBudgetIntentDeterministically("veg pizza and fries under ₹200");
    expect(p1.budgetCapInr).toBe(200);
    expect(p1.dietary).toBe("VEG");
    expect(p1.items.map((i) => i.label)).toEqual(["pizza", "fries"]);

    const p2 = parseBudgetIntentDeterministically("chicken biryani and coke under ₹220");
    expect(p2.budgetCapInr).toBe(220);
    expect(p2.dietary).toBe("NON_VEG");
    expect(p2.items[0].requiresNonVeg).toBe(true);
    expect(p2.items[1].requiresNonVeg).toBe(false);

    const p3 = parseBudgetIntentDeterministically("paneer roll and cold coffee under ₹160");
    expect(p3.budgetCapInr).toBe(160);
    expect(p3.dietary).toBe("VEG");
    expect(p3.items.map((i) => i.label)).toEqual(["paneer roll", "cold coffee"]);

    const p4 = parseBudgetIntentDeterministically("2 veg burgers and fries under ₹250");
    expect(p4.budgetCapInr).toBe(250);
    expect(p4.dietary).toBe("VEG");
    expect(p4.items[0].quantity).toBe(2);
    expect(p4.items[0].label).toBe("burger");

    const p5 = parseBudgetIntentDeterministically("sushi and matcha under ₹150");
    expect(p5.budgetCapInr).toBe(150);
    expect(p5.items.map((i) => i.label)).toEqual(["sushi", "matcha"]);
  });

  it("keeps compound paneer roll and chole bhature precision without matching unrelated items", () => {
    const parsed = parseBudgetIntentDeterministically("paneer roll and chole bhature under ₹300");
    const paneerRollIntent = parsed.items[0];
    const choleIntent = parsed.items[1];

    expect(
      matchScoreForIntent(
        { menuItemId: "1", restaurantId: "r1", name: "Paneer Tikka Roll", price: 120, isVeg: true, inStock: 1 },
        paneerRollIntent
      )
    ).toBeGreaterThanOrEqual(60);

    expect(
      matchScoreForIntent(
        { menuItemId: "2", restaurantId: "r1", name: "Teriyaki Paneer Wrap", price: 199, isVeg: true, inStock: 1 },
        paneerRollIntent
      )
    ).toBeGreaterThanOrEqual(60);

    expect(
      matchScoreForIntent(
        { menuItemId: "3", restaurantId: "r1", name: "Aloo Roll", price: 75, isVeg: true, inStock: 1 },
        paneerRollIntent
      )
    ).toBe(0);

    expect(
      matchScoreForIntent(
        { menuItemId: "4", restaurantId: "r1", name: "Paneer & Capsicum Pizza", price: 109, isVeg: true, inStock: 1 },
        paneerRollIntent
      )
    ).toBe(0);

    expect(
      matchScoreForIntent(
        { menuItemId: "5", restaurantId: "r1", name: "Special Chole Bhature", price: 99, isVeg: true, inStock: 1 },
        choleIntent
      )
    ).toBeGreaterThanOrEqual(60);

    expect(
      matchScoreForIntent(
        { menuItemId: "6", restaurantId: "r1", name: "Chole Chawal Bowl", price: 99, isVeg: true, inStock: 1 },
        choleIntent
      )
    ).toBe(0);
  });
});
