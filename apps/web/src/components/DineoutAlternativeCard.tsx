import { AlertTriangle, CalendarCheck, CloudRain, ExternalLink, Footprints, Star } from "lucide-react";
import { useTruePrice } from "../store/useTruePriceStore";

export function DineoutAlternativeCard() {
  const { searchResult, openDineoutModal, context, dineoutCoordSource, requestBrowserGps } = useTruePrice();

  if (!searchResult) return null;

  const { dineoutComparison: card, dineoutSkippedReason } = searchResult;
  const showCoordWarning = context.mode === "LIVE_MCP" && dineoutCoordSource !== "GPS";

  if (!card && dineoutSkippedReason) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-[#5D1049]/15 bg-[#FDF2F8]/70 px-4 py-2.5 text-xs font-medium text-[#5D1049]">
        <CloudRain className="h-4 w-4 shrink-0" />
        <span>{dineoutSkippedReason}</span>
      </div>
    );
  }

  if (!card) return null;

  const isLiveOfferEstimate = card.comparisonMode === "LIVE_OFFER_ESTIMATE";

  const triggerText = isLiveOfferEstimate
    ? card.ratingDeltaVsBestDelivery > 0
      ? `+${card.ratingDeltaVsBestDelivery.toFixed(1)}★ Higher Rated Nearby`
      : "Live Walk-In Offer Nearby"
    : card.triggerReason === "BOTH"
    ? `₹${card.savingsVsBestDelivery.toFixed(2)} Cheaper & +${card.ratingDeltaVsBestDelivery.toFixed(1)}★ Higher Rated`
    : card.triggerReason === "LOWER_PRICE"
    ? `₹${card.savingsVsBestDelivery.toFixed(2)} Cheaper All-In`
    : `+${card.ratingDeltaVsBestDelivery.toFixed(1)}★ Higher Rated Within Budget`;

  return (
    <section className="overflow-hidden rounded-2xl border border-[#5D1049]/25 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#5D1049] px-4 py-2.5 text-white">
        <div className="flex items-center gap-2 text-xs font-extrabold tracking-wide">
          <Footprints className="h-4 w-4" />
          <span>
            SWIGGY DINEOUT WALK-IN • {Math.round(card.distanceKm * 1000)}m ({card.walkTimeMins} min walk)
          </span>
        </div>
        <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-pink-100">
          {triggerText}
        </span>
      </div>

      {showCoordWarning && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] text-amber-900">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
            Dineout search is using the default campus coordinates instead of your saved delivery city.
          </span>
          <button
            type="button"
            onClick={requestBrowserGps}
            className="font-bold text-[#5D1049] hover:underline"
          >
            Use Browser GPS
          </button>
        </div>
      )}

      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-extrabold text-[#1C1C1C]">
              {card.restaurantName}
            </h3>
            <div className="mt-1 flex items-center gap-2 text-xs text-[#535665]">
              <span className="inline-flex items-center gap-1 rounded bg-[#1BA672] px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                <Star className="h-3 w-3 fill-white" />
                {card.rating.toFixed(1)}
              </span>
              {card.ratingCount > 0 && <span>({card.ratingCount.toLocaleString()} ratings)</span>}
              <span>•</span>
              <span>{card.locality}</span>
            </div>
          </div>

          {isLiveOfferEstimate ? (
            <div className="text-right">
              <div className="font-mono text-sm font-extrabold text-[#5D1049]">
                {card.costForTwo || "See venue menu"}
              </div>
              <div className="text-[10px] font-bold uppercase text-[#7E808C]">Live Walk-In Est.</div>
            </div>
          ) : (
            <div className="text-right">
              <div className="tabular-rupee font-mono text-xs text-[#7E808C] line-through">
                ₹{(card.estimatedBaseTotal * 1.05).toFixed(2)}
              </div>
              <div className="tabular-rupee font-mono text-xl font-extrabold text-[#5D1049]">
                ₹{card.estimatedNetPayable.toFixed(2)}
              </div>
              <div className="text-[10px] font-bold uppercase text-[#5D1049]">Walk-In All-In</div>
            </div>
          )}
        </div>

        <div className="mt-3 rounded-xl border border-[#5D1049]/15 bg-[#FDF2F8]/60 p-3 text-xs text-[#535665]">
          {isLiveOfferEstimate ? (
            <>
              <div className="font-semibold text-[#1C1C1C]">{card.dineoutOfferTitle}</div>
              {card.availableDeals && card.availableDeals.length > 1 && (
                <div className="mt-1 text-[11px] text-[#535665]">
                  Also available: {card.availableDeals.slice(1, 3).join(" • ")}
                </div>
              )}
              <div className="mt-1 text-[11px] text-[#535665]">
                Swiggy Dineout search does not return dish-level prices — tap &quot;Check Free Slots&quot; for live deals.
              </div>
              <div className="mt-1 text-[11px] font-semibold text-[#1BA672]">
                ₹0 Delivery • ₹0 Packaging • ₹0 Platform Fee
              </div>
            </>
          ) : (
            <>
              <div className="font-semibold text-[#1C1C1C]">
                {card.matchedDishes.map((d) => `${d.name} (₹${d.price})`).join(" + ")}
              </div>
              <div className="mt-1 font-mono text-[11px]">
                ₹{card.estimatedBaseTotal.toFixed(0)} Base - ₹{card.estimatedDiscount.toFixed(2)} (
                {card.dineoutOfferTitle}) + ₹{card.estimatedGst.toFixed(2)} GST ={" "}
                <strong className="text-[#5D1049]">₹{card.estimatedNetPayable.toFixed(2)}</strong>
              </div>
              <div className="mt-1 text-[11px] font-semibold text-[#1BA672]">
                ₹0 Delivery • ₹0 Packaging • ₹0 Platform Fee
              </div>
            </>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => openDineoutModal(card)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#5D1049] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#470B38]"
          >
            <CalendarCheck className="h-4 w-4" />
            {card.nextAvailableSlot
              ? `Book Free Slot (${card.nextAvailableSlot.displayTime})`
              : "Check Free Slots"}
          </button>
          <a
            href={card.directionsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#5D1049]/30 px-4 py-2.5 text-xs font-bold text-[#5D1049] hover:bg-[#FDF2F8]"
          >
            Directions
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </section>
  );
}
