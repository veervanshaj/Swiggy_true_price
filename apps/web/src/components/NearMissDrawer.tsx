import { useState } from "react";
import { ChevronDown, ChevronUp, Crown, Sparkles } from "lucide-react";
import { useTruePrice } from "../store/useTruePriceStore";

export function NearMissDrawer() {
  const { searchResult, updateContext, runSearch, context } = useTruePrice();
  const [expanded, setExpanded] = useState(false);

  if (!searchResult) return null;

  const { nearMisses, results, intent, meta } = searchResult;
  const zeroResults = results.length === 0;
  const isOpen = zeroResults || expanded;

  if (nearMisses.length === 0 && !zeroResults) return null;

  const noPairsFound = meta.totalCartPairsEvaluated === 0;
  const unmatchedList = meta.unmatchedIntentLabels ?? [];

  return (
    <section className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
      {zeroResults ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-[#1C1C1C]">
              {noPairsFound
                ? "No matching restaurant combination found right now"
                : `No verified multi-item cart fits under ₹${intent.budgetCapInr}`}
            </h3>
            <p className="mt-1 text-xs text-[#535665]">
              {noPairsFound ? (
                unmatchedList.length > 0 ? (
                  <>
                    Scanned {meta.totalRestaurantsScanned} open stores, but no store matched{" "}
                    <strong className="capitalize text-[#1C1C1C]">
                      {unmatchedList.join(", ")}
                    </strong>{" "}
                    under your current dietary filter ({intent.dietary}). Try broadening the dish
                    name or switching diet filter.
                  </>
                ) : (
                  <>
                    Scanned {meta.totalRestaurantsScanned} open stores across{" "}
                    {intent.items.map((i) => i.label).join(" + ")}, but item prices exceeded your
                    search ceiling or could not be paired. Try simpler dish keywords.
                  </>
                )
              ) : (
                <>
                  Evaluated {meta.totalCartPairsEvaluated} cart combinations across{" "}
                  {meta.totalRestaurantsScanned} open stores, but all exceeded ₹{intent.budgetCapInr}.
                </>
              )}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            {meta.suggestedBudgetBumpInr ? (
              <button
                type="button"
                onClick={() =>
                  void runSearch(intent.rawQuery, {
                    ...intent,
                    budgetCapInr: meta.suggestedBudgetBumpInr
                  })
                }
                className="rounded-xl bg-[#FC8019] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#E56D0B]"
              >
                Bump budget to ₹{meta.suggestedBudgetBumpInr}
              </button>
            ) : (
              context.mode === "LIVE_MCP" && (
                <button
                  type="button"
                  onClick={() => updateContext({ mode: "SANDBOX" }, true)}
                  className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] px-3.5 py-2 text-xs font-bold text-[#1C1C1C] hover:border-[#FC8019]"
                >
                  Try in Local MCP
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#535665] hover:text-[#1C1C1C]"
        >
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#FC8019]" />
            <span>
              {nearMisses.length} higher-rated option{nearMisses.length > 1 ? "s" : ""} slightly over
              ₹{intent.budgetCapInr} (
              <span className="tabular-rupee font-mono text-[#1C1C1C]">
                +₹{(nearMisses[0].bill.netPayable - intent.budgetCapInr).toFixed(2)}
              </span>
              )
            </span>
          </span>
          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      )}

      {isOpen && nearMisses.length > 0 && (
        <div className="mt-3 space-y-2.5 border-t border-[#E8EAED] pt-3">
          {nearMisses.map((nm) => (
            <div
              key={nm.cartCandidateId}
              className="flex flex-col justify-between gap-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-bold text-[#1C1C1C]">
                    {nm.restaurantName}
                  </span>
                  <span className="rounded bg-[#1BA672] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    {nm.restaurantRating.toFixed(1)}★
                  </span>
                  <span className="tabular-rupee font-mono text-xs font-bold text-[#E23744]">
                    ₹{nm.bill.netPayable.toFixed(2)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#535665]">
                  {nm.items.map((i) => `${i.quantity}× ${i.name}`).join(" + ")}
                </p>
                {nm.rescueHint && (
                  <p className="mt-1 text-[11px] font-medium text-[#FC8019]">{nm.rescueHint}</p>
                )}
              </div>

              {nm.swOneRescuedTotal !== undefined && (
                <button
                  type="button"
                  onClick={() => updateContext({ swiggyOneActive: true }, true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#FFF4EC] px-3 py-2 text-xs font-bold text-[#FC8019] ring-1 ring-[#FC8019]/30 hover:bg-[#FC8019] hover:text-white"
                >
                  <Crown className="h-3.5 w-3.5" />
                  Try with Swiggy One → ₹{nm.swOneRescuedTotal.toFixed(2)}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
