import { describe, expect, it } from "vitest";
import { resolveDefaultItemCustomization } from "../engine/customizationHelper.js";
import type { MenuItemSummary } from "../types.js";

describe("resolveDefaultItemCustomization", () => {
  it("selects default variantsV2 option and honors dependsOn dependencies", () => {
    const item: MenuItemSummary = {
      menuItemId: "piz_v2",
      restaurantId: "r1",
      name: "Farmhouse Pizza",
      price: 0,
      isVeg: true,
      inStock: 1,
      priceModel: "combination",
      variantsV2: [
        {
          groupId: "g_size",
          name: "Size",
          variations: [
            { id: "v_reg", name: "Regular", price: 199, isDefault: true, inStock: 1 },
            { id: "v_med", name: "Medium", price: 349, inStock: 1 }
          ]
        },
        {
          groupId: "g_crust",
          name: "Crust",
          variations: [
            {
              id: "c_med_pan",
              name: "Medium Pan",
              price: 369,
              inStock: 1,
              dependsOn: { groupId: "g_size", variationId: "v_med" }
            },
            {
              id: "c_reg_hand",
              name: "Hand Tossed",
              price: 199,
              inStock: 1,
              dependsOn: { groupId: "g_size", variationId: "v_reg" }
            }
          ]
        }
      ]
    };

    const res = resolveDefaultItemCustomization(item);
    expect(res.variationId).toBeUndefined(); // Never mixes legacy and v2
    expect(res.variantsV2).toEqual([
      { groupId: "g_size", variationId: "v_reg", name: "Regular", price: 199 },
      { groupId: "g_crust", variationId: "c_reg_hand", name: "Hand Tossed", price: 199 }
    ]);
    expect(res.unitPrice).toBe(199);
    expect(res.variationLabel).toBe("Regular / Hand Tossed");
  });

  it("handles additive priceModel with legacy variations and marks required addons", () => {
    const item: MenuItemSummary = {
      menuItemId: "roll_1",
      restaurantId: "r2",
      name: "Paneer Roll",
      price: 120,
      isVeg: true,
      inStock: 1,
      priceModel: "additive",
      variations: [
        { variationId: "var_single", groupId: "grp_roll", label: "Single", price: 0, isDefault: true, inStock: 1 },
        { variationId: "var_double", groupId: "grp_roll", label: "Double", price: 40, inStock: 1 }
      ],
      addons: [
        {
          groupId: "add_dip",
          groupName: "Choose Dip",
          minAddons: 1,
          choices: [{ choiceId: "c_mint", name: "Mint Dip", price: 15 }]
        }
      ]
    };

    const res = resolveDefaultItemCustomization(item);
    expect(res.variantsV2).toBeUndefined();
    expect(res.variationId).toBe("var_single");
    expect(res.variationGroupId).toBe("grp_roll");
    expect(res.unitPrice).toBe(120);
    expect(res.requiresManualAddonSelection).toBe(true);
  });

  it("uses additive math properly when default legacy variation adds cost", () => {
    const item: MenuItemSummary = {
      menuItemId: "bev_1",
      restaurantId: "r2",
      name: "Cold Coffee",
      price: 80,
      isVeg: true,
      inStock: 1,
      priceModel: "additive",
      variations: [
        { variationId: "var_std", label: "Standard", price: 15, isDefault: true, inStock: 1 }
      ]
    };

    const res = resolveDefaultItemCustomization(item);
    expect(res.unitPrice).toBe(95);
  });
});
