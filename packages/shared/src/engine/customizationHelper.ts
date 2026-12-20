import type {
  CartVariantV2Selection,
  MenuItemSummary,
  MenuItemVariation,
  VariantV2Option
} from "../types.js";
import { round2 } from "./billCalculator.js";

export interface ResolvedItemCustomization {
  unitPrice: number;
  variationId?: string;
  variationGroupId?: string;
  variationLabel?: string;
  variantsV2?: CartVariantV2Selection[];
  requiresManualAddonSelection: boolean;
}

/**
 * Selects a single valid default variant for a menu item returned by Swiggy MCP.
 * Strictly honors Swiggy's rule: use EITHER legacy `variations` OR `variantsV2`, never both.
 * Also honors `dependsOn` links across `variantsV2` groups and `priceModel` (`additive` | `combination`).
 */
export function resolveDefaultItemCustomization(item: MenuItemSummary): ResolvedItemCustomization {
  const requiresManualAddonSelection = Boolean(
    item.addons?.some((group) => (group.minAddons ?? 0) > 0)
  );

  // Format 1: variantsV2 (new multi-group format) — takes priority when present
  if (item.variantsV2 && item.variantsV2.length > 0) {
    const selectedByGroup = new Map<string, VariantV2Option>();

    // First pick independent groups (no dependsOn), preferring default then first in-stock
    for (const group of item.variantsV2) {
      const available = group.variations.filter((v) => v.inStock === undefined || v.inStock !== 0);
      if (available.length === 0) continue;
      const indep = available.filter((v) => !v.dependsOn);
      if (indep.length > 0) {
        const chosen = indep.find((v) => v.isDefault) ?? indep[0];
        selectedByGroup.set(group.groupId, chosen);
      }
    }

    // Next pick dependent groups whose `dependsOn` matches an already selected parent
    for (const group of item.variantsV2) {
      if (selectedByGroup.has(group.groupId)) continue;
      const available = group.variations.filter((v) => v.inStock === undefined || v.inStock !== 0);
      if (available.length === 0) continue;

      const depMatched = available.filter(
        (v) => v.dependsOn && selectedByGroup.get(v.dependsOn.groupId)?.id === v.dependsOn.variationId
      );
      const pool = depMatched.length > 0 ? depMatched : available;
      const chosen = pool.find((v) => v.isDefault) ?? pool[0];
      selectedByGroup.set(group.groupId, chosen);
    }

    const variantsV2: CartVariantV2Selection[] = [];
    for (const group of item.variantsV2) {
      const chosen = selectedByGroup.get(group.groupId);
      if (!chosen) continue;
      variantsV2.push({
        groupId: group.groupId,
        variationId: chosen.id,
        name: chosen.name,
        price: chosen.price
      });
    }

    let unitPrice = item.price;
    if (variantsV2.length > 0) {
      const priceSum = variantsV2.reduce((sum, v) => sum + (v.price ?? 0), 0);
      const anyPrice = variantsV2.some((v) => typeof v.price === "number" && v.price > 0);
      if (item.priceModel === "additive") {
        unitPrice = round2(item.price + priceSum);
      } else if (item.priceModel === "combination") {
        unitPrice = anyPrice ? round2(Math.max(...variantsV2.map((v) => v.price ?? 0))) : item.price;
      } else if (item.price <= 0 && anyPrice) {
        unitPrice = round2(priceSum);
      }
    }

    return {
      unitPrice,
      variantsV2: variantsV2.length > 0 ? variantsV2 : undefined,
      variationLabel: variantsV2.length > 0 ? variantsV2.map((v) => v.name).filter(Boolean).join(" / ") : undefined,
      requiresManualAddonSelection
    };
  }

  // Format 2: legacy single-variant `variations` array
  if (item.variations && item.variations.length > 0) {
    const available: MenuItemVariation[] = item.variations.filter(
      (v) => v.inStock === undefined || v.inStock !== 0
    );
    const chosen =
      available.find((v) => v.isDefault) ??
      available.sort((a, b) => a.price - b.price)[0] ??
      item.variations[0];

    let unitPrice = item.price;
    if (chosen) {
      if (item.priceModel === "additive") {
        unitPrice = round2(item.price + (chosen.price || 0));
      } else if (chosen.price > 0) {
        unitPrice = round2(chosen.price);
      }
    }

    return {
      unitPrice,
      variationId: chosen?.variationId,
      variationGroupId: chosen?.groupId,
      variationLabel: chosen?.label,
      requiresManualAddonSelection
    };
  }

  return {
    unitPrice: item.price,
    requiresManualAddonSelection
  };
}
