import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, Layers, ShieldCheck, Sparkles, Star, Tag } from "lucide-react";
import type { PriceTierLabel, RankedCartResult } from "@swiggy-trueprice/shared";
import { useTruePrice } from "../store/useTruePriceStore";
import { BillBreakdownAccordion } from "./BillBreakdownAccordion";

const TIER_STYLES: Record<PriceTierLabel, { label: string; cls: string }> = {
  LOWEST_COST: {
    label: "Lowest Cost",
    cls: "bg-[#ECFDF5] text-[#1BA672] border border-[#1BA672]/25"
  },
  MID_RANGE: {
    label: "Mid-Range",
    cls: "bg-slate-100 text-[#535665] border border-[#E8EAED]"
  },
  NEAR_BUDGET_MAX: {
    label: "Near Budget Max",
    cls: "bg-[#FFF4EC] text-[#FC8019] border border-[#FC8019]/25"
  }
};

export function RankedCartCard({
  card,
  isBestSmartPick = false
}: {
  card: RankedCartResult;
  isBestSmartPick?: boolean;
}) {
  const { openCartSheet, setSelectedScoreCard, selectedScoreCard, context } = useTruePrice();
  const [billOpen, setBillOpen] = useState(card.rank === 1 || isBestSmartPick);
  const [scoreOpen, setScoreOpen] = useState(false);

  const isSelectedForInspector = selectedScoreCard?.cartCandidateId === card.cartCandidateId;
  const isUncheckedLiveCoupons =
    context.mode === "LIVE_MCP" &&
    card.pricingStatus === "TRUEPRICE_ESTIMATED" &&
    card.availableCouponsEvaluated === 0;
  const tierMeta = card.priceTier ? TIER_STYLES[card.priceTier] : null;
  const couponsList = card.isSplitCart
    ? card.legs.filter((l) => l.appliedCoupon).map((l) => ({
        store: l.restaurantName,
        coupon: l.appliedCoupon!
      }))
    : card.appliedCoupon
    ? [{ store: card.restaurantName, coupon: card.appliedCoupon }]
    : [];

  return (
    <article
      onMouseEnter={() => setSelectedScoreCard(card)}
      className={`rounded-2xl border bg-white p-4 transition sm:p-5 ${
        isBestSmartPick
          ? "border-[#FC8019] shadow-md ring-1 ring-[#FC8019]/15"
          : isSelectedForInspector
          ? "border-[#FC8019]/60 shadow-sm"
          : "border-[#E8EAED] shadow-sm hover:border-[#D0D5DD]"
      }`}
    >
      {/* Top Strip */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-[#F8F9FA] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#535665]">
              Option #{card.rank}
            </span>

            {tierMeta && (
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${tierMeta.cls}`}>
                {tierMeta.label}
              </span>
            )}

            {isBestSmartPick && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FC8019] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                <Sparkles className="h-3 w-3" />
                TruePrice Best Pick
              </span>
            )}

            {card.isSplitCart ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700">
                <Layers className="h-3 w-3" />
                {card.legs.length}-Store Split • {card.legs.length} Checkouts
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-[#535665]">
                1-Store Cart
              </span>
            )}

            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                card.pricingStatus === "LIVE_CART_VERIFIED"
                  ? "bg-[#ECFDF5] text-[#1BA672]"
                  : "bg-[#F8F9FA] text-[#535665]"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {card.pricingStatus === "LIVE_CART_VERIFIED"
                ? "Live Cart Verified"
                : isUncheckedLiveCoupons
                ? "Before Live Coupons"
                : "Estimated All-In"}
            </span>
          </div>

          <h2 className="mt-2 font-display text-base font-extrabold text-[#1C1C1C] sm:text-lg">
            {card.restaurantName}
          </h2>

          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#535665]">
            <span className="inline-flex items-center gap-1 rounded-md bg-[#1BA672] px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
              <Star className="h-3 w-3 fill-white" />
              {card.restaurantRating.toFixed(1)}
            </span>
            <span className="text-[#7E808C]">({card.ratingCount.toLocaleString()})</span>
            <span>•</span>
            <span>
              {card.etaMins} mins {card.isSplitCart ? "(parallel)" : ""} • {card.distanceKm.toFixed(1)} km
            </span>
          </div>
        </div>

        {/* Right-Aligned Hero Price Block */}
        <div className="shrink-0 text-right">
          <div className="tabular-rupee font-mono text-xs text-[#7E808C] line-through">
            ₹{card.bill.grossWithoutDiscounts.toFixed(2)}
          </div>
          <div className="tabular-rupee font-mono text-xl font-extrabold text-[#1C1C1C] sm:text-2xl">
            ₹{card.bill.netPayable.toFixed(2)}
          </div>
          <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 font-mono text-[11px] font-bold text-[#1BA672]">
            Save ₹{card.bill.effectiveSavings.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Bundled Items Strip (Per-Leg for split carts) */}
      {card.isSplitCart ? (
        <div className="mt-3 space-y-1.5">
          {card.legs.map((leg, lIdx) => (
            <div
              key={leg.restaurantId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-800">
                  Leg {lIdx + 1}/{card.legs.length}
                </span>
                <span className="font-bold text-[#1C1C1C]">{leg.restaurantName}:</span>
                {leg.items.map((item) => (
                  <span key={item.menuItemId} className="inline-flex items-center gap-1.5 font-medium">
                    <span
                      className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${
                        item.isVeg ? "border-[#1BA672]" : "border-[#E23744]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          item.isVeg ? "bg-[#1BA672]" : "bg-[#E23744]"
                        }`}
                      />
                    </span>
                    <span>
                      {item.quantity}× {item.name}
                    </span>
                    <span className="tabular-rupee font-mono text-[#7E808C]">(₹{item.unitPrice})</span>
                  </span>
                ))}
              </div>
              <span className="tabular-rupee font-mono text-xs font-bold text-[#1C1C1C]">
                ₹{leg.bill.netPayable.toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] px-3 py-2 text-xs text-[#1C1C1C]">
          {card.items.map((item, idx) => (
            <span key={item.menuItemId} className="inline-flex items-center gap-1.5 font-medium">
              {idx > 0 && <span className="text-[#7E808C]">+</span>}
              <span
                title={item.isVeg ? "Veg" : "Non-Veg"}
                className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${
                  item.isVeg ? "border-[#1BA672]" : "border-[#E23744]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    item.isVeg ? "bg-[#1BA672]" : "bg-[#E23744]"
                  }`}
                />
              </span>
              <span>
                {item.quantity}× {item.name}
              </span>
              <span className="tabular-rupee font-mono text-[#7E808C]">(₹{item.unitPrice})</span>
              {item.isComboSku && (
                <span className="rounded bg-[#FFF4EC] px-1.5 py-0.5 text-[10px] font-extrabold text-[#FC8019]">
                  COMBO
                </span>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Coupon + Score Mini-Row */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {couponsList.length > 0 ? (
            couponsList.map((entry) => (
              <span
                key={`${entry.store}_${entry.coupon.code}`}
                className="inline-flex items-center gap-1 rounded-full border border-[#1BA672]/30 bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#1BA672]"
              >
                <Tag className="h-3 w-3" />
                {entry.coupon.code} (-₹{entry.coupon.discountAmount.toFixed(0)})
              </span>
            ))
          ) : (
            <span
              title={
                isUncheckedLiveCoupons
                  ? "Live Swiggy coupons are fetched when you click Load Pre-Built Cart (or raise autoVerifyTopN in Inspector)."
                  : undefined
              }
              className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                isUncheckedLiveCoupons
                  ? "border border-amber-300/70 bg-amber-50 font-medium text-amber-800"
                  : "bg-[#F8F9FA] text-[#7E808C]"
              }`}
            >
              {isUncheckedLiveCoupons
                ? "Before live coupons (checked on Load Cart)"
                : "No coupon needed"}
            </span>
          )}

          {card.bill.ecoSaverDiscount > 0 && (
            <span className="rounded-full border border-[#1BA672]/25 bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#1BA672]">
              Eco Saver (-₹{card.bill.ecoSaverDiscount.toFixed(0)})
            </span>
          )}
          {card.bill.swiggyOneWaiver > 0 && (
            <span className="rounded-full border border-[#FC8019]/30 bg-[#FFF4EC] px-2 py-0.5 text-[11px] font-semibold text-[#FC8019]">
              Swiggy One (-₹{card.bill.swiggyOneWaiver.toFixed(0)} del)
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setScoreOpen((v) => !v)}
          className="inline-flex items-center gap-1 rounded-full border border-[#E8EAED] bg-[#F8F9FA] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#1C1C1C] hover:border-[#FC8019]"
        >
          Smart Score: {card.score.compositeScore.toFixed(1)}/100
          {scoreOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {/* Expandable Score Breakdown */}
      {scoreOpen && (
        <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-2.5 text-[11px]">
          <div>
            <div className="text-[#7E808C]">Quality (50%)</div>
            <div className="font-mono font-bold text-[#1C1C1C]">
              {card.score.qualityScore.toFixed(1)}
            </div>
          </div>
          <div>
            <div className="text-[#7E808C]">Budget Fit (30%)</div>
            <div className="font-mono font-bold text-[#1C1C1C]">
              {card.score.budgetUtilizationScore.toFixed(1)}
            </div>
          </div>
          <div>
            <div className="text-[#7E808C]">
              Savings Eff (20%){card.isSplitCart ? " • -4 split" : ""}
            </div>
            <div className="font-mono font-bold text-[#1BA672]">
              {card.score.discountEfficiencyScore.toFixed(1)}
            </div>
          </div>
        </div>
      )}

      {/* Bill Breakdown Accordion Toggle */}
      <button
        type="button"
        onClick={() => setBillOpen((v) => !v)}
        className="mt-3 flex w-full items-center justify-between text-xs font-semibold text-[#535665] hover:text-[#1C1C1C]"
      >
        <span>
          Exact All-Inclusive Bill Breakdown
          {card.isSplitCart ? ` (${card.legs.length} Store Legs)` : ""}
        </span>
        {billOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      {billOpen && (
        <BillBreakdownAccordion
          bill={card.bill}
          appliedCoupon={card.appliedCoupon}
          legs={card.legs}
        />
      )}

      {/* Primary CTA */}
      <button
        type="button"
        onClick={() => openCartSheet(card)}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#FC8019] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#E56D0B]"
      >
        <span>
          {card.isSplitCart
            ? `Load ${card.legs.length}-Store Split Cart • ₹${card.bill.netPayable.toFixed(2)}`
            : `Load Pre-Built Cart • ₹${card.bill.netPayable.toFixed(2)}`}
        </span>
        <ArrowRight className="h-4 w-4" />
      </button>
    </article>
  );
}
