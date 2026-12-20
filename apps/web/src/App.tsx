import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDownUp, Clock, Info, Layers, RefreshCw, Sparkles, Wifi } from "lucide-react";
import type { SortMode, StoreCountFilter } from "@swiggy-trueprice/shared";
import { AddressPickerModal } from "./components/AddressPickerModal";
import { CartCheckoutSheet } from "./components/CartCheckoutSheet";
import { DineoutAlternativeCard } from "./components/DineoutAlternativeCard";
import { DineoutBookingModal } from "./components/DineoutBookingModal";
import { IntentPillsBar } from "./components/IntentPillsBar";
import { McpInspectorDrawer } from "./components/McpInspectorDrawer";
import { NearMissDrawer } from "./components/NearMissDrawer";
import { OAuthConnectModal } from "./components/OAuthConnectModal";
import { PromptSearchBox } from "./components/PromptSearchBox";
import { RankedCartCard } from "./components/RankedCartCard";
import { ThinkingStepper } from "./components/ThinkingStepper";
import { TopUtilityBar } from "./components/TopUtilityBar";
import { TruePriceProvider, useTruePrice } from "./store/useTruePriceStore";

function PriceLockBadge({ expiresAt }: { expiresAt: string }) {
  const [remainingSec, setRemainingSec] = useState(300);

  useEffect(() => {
    const update = () => {
      const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
      setRemainingSec(diff);
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [expiresAt]);

  const mins = Math.floor(remainingSec / 60);
  const secs = String(remainingSec % 60).padStart(2, "0");

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#1BA672]/25 bg-[#ECFDF5] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#1BA672]">
      <Clock className="h-3 w-3" />
      Price-Lock {mins}:{secs}
    </span>
  );
}

const SORT_LABELS: Record<SortMode, string> = {
  CHEAP_TO_MAX: "Cheap → Max",
  SMART_RANK: "Smart Quality Rank",
  MAX_NEAR_CAP: "Max Near Cap"
};

function TruePriceWorkspace() {
  const {
    searchResult,
    sortMode,
    setSortMode,
    storeFilter,
    setStoreFilter,
    searchError,
    searchErrorCode,
    inspectorOpen,
    runSearch,
    openCartSheet,
    updateContext,
    setOauthModalOpen,
    disconnectLiveSwiggy,
    localMcpConnected
  } = useTruePrice();

  useEffect(() => {
    void runSearch("veg pizza and fries under ₹200");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bestSmartPick = useMemo(() => {
    if (!searchResult || searchResult.results.length === 0) return null;
    return (
      searchResult.results.find(
        (r) => r.cartCandidateId === searchResult.meta.bestSmartPickCartId
      ) ??
      [...searchResult.results].sort(
        (a, b) => b.score.compositeScore - a.score.compositeScore
      )[0]
    );
  }, [searchResult]);

  const displayedResults = useMemo(() => {
    if (!searchResult) return [];
    let list = [...searchResult.results];

    if (storeFilter === "SINGLE_STORE") {
      list = list.filter((r) => !r.isSplitCart);
    } else if (storeFilter === "MULTI_STORE") {
      list = list.filter((r) => r.isSplitCart);
    }

    if (sortMode === "CHEAP_TO_MAX") {
      list.sort((a, b) => a.bill.netPayable - b.bill.netPayable);
    } else if (sortMode === "MAX_NEAR_CAP") {
      list.sort((a, b) => b.bill.netPayable - a.bill.netPayable);
    } else {
      list.sort((a, b) => b.score.compositeScore - a.score.compositeScore);
    }
    return list;
  }, [searchResult, sortMode, storeFilter]);

  return (
    <div className="min-h-screen bg-[#F8F9FA]">
      <TopUtilityBar />

      <main className={`mx-auto px-3 py-5 sm:px-5 ${inspectorOpen ? "max-w-7xl" : "max-w-3xl"}`}>
        <div
          className={`grid gap-5 ${
            inspectorOpen ? "grid-cols-1 lg:grid-cols-[64fr_36fr]" : "grid-cols-1"
          }`}
        >
          {/* Consumer Column */}
          <div className="space-y-4">
            <PromptSearchBox />
            <IntentPillsBar />
            <ThinkingStepper />

            {searchError && (
              <div className="rounded-2xl border border-[#E23744]/35 bg-red-50 p-4 text-xs text-[#1C1C1C]">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E23744]" />
                  <div className="flex-1 space-y-2">
                    <div className="font-bold text-[#E23744]">
                      {searchErrorCode === "RATE_LIMITED"
                        ? "Swiggy Live MCP Rate-Limited (HTTP 429)"
                        : searchErrorCode === "AUTH_REQUIRED"
                        ? "Swiggy Login Required"
                        : "MCP Request Failed"}
                    </div>
                    <p className="text-[#535665]">{searchError}</p>
                    {searchErrorCode === "RATE_LIMITED" && (
                      <p className="text-[11px] text-[#535665]">
                        Swiggy&apos;s API gateway (<code>agentgateway</code>) is currently throttling
                        your localhost OAuth session. You can retry after cooldown, re-authenticate
                        with Swiggy, or switch to the real Local Streamable HTTP MCP Server right
                        now.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void runSearch()}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E8EAED] bg-white px-3 py-1.5 font-semibold text-[#1C1C1C] hover:border-[#FC8019]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await disconnectLiveSwiggy();
                          setOauthModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E8EAED] bg-white px-3 py-1.5 font-semibold text-[#1C1C1C] hover:border-[#1BA672]"
                      >
                        <Wifi className="h-3.5 w-3.5 text-[#1BA672]" />
                        Re-login Swiggy
                      </button>
                      <button
                        type="button"
                        onClick={() => updateContext({ mode: "SANDBOX" }, true)}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#FC8019] px-3 py-1.5 font-bold text-white hover:bg-[#E56D0B]"
                      >
                        Use {localMcpConnected ? "Local MCP (:3002)" : "Sandbox Mode"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {searchResult && (
              <>
                {/* Results Header + Sort & Store Filters */}
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-display text-sm font-extrabold text-[#1C1C1C]">
                        {displayedResults.length} option{displayedResults.length === 1 ? "" : "s"} under ₹
                        {searchResult.intent.budgetCapInr}
                      </span>
                      <span
                        title="Default ladder runs from cheapest all-in price up to budget cap; Best Pick highlights highest Bayesian Quality + Budget Fit"
                        className="inline-flex items-center gap-1 text-[11px] text-[#7E808C]"
                      >
                        <Info className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">
                          {searchResult.meta.singleStoreCount ?? 0} 1-store •{" "}
                          {searchResult.meta.multiStoreCount ?? 0} split
                        </span>
                      </span>
                    </div>

                    <PriceLockBadge expiresAt={searchResult.priceLockExpiresAt} />
                  </div>

                  {/* Quick Sort Pills + Store Count Filter */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1 rounded-full border border-[#E8EAED] bg-white p-0.5">
                      {(["CHEAP_TO_MAX", "SMART_RANK", "MAX_NEAR_CAP"] as SortMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSortMode(mode)}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                            sortMode === mode
                              ? "bg-[#FC8019] text-white"
                              : "text-[#535665] hover:text-[#1C1C1C]"
                          }`}
                        >
                          {mode === "CHEAP_TO_MAX" && <ArrowDownUp className="h-3 w-3" />}
                          {SORT_LABELS[mode]}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1 rounded-full border border-[#E8EAED] bg-white p-0.5">
                      {(
                        [
                          { id: "ALL", label: "All" },
                          { id: "SINGLE_STORE", label: "1-Store" },
                          { id: "MULTI_STORE", label: "2+ Stores" }
                        ] as Array<{ id: StoreCountFilter; label: string }>
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setStoreFilter(f.id)}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                            storeFilter === f.id
                              ? "bg-[#1C1C1C] text-white"
                              : "text-[#535665] hover:text-[#1C1C1C]"
                          }`}
                        >
                          {f.id === "MULTI_STORE" && <Layers className="h-3 w-3" />}
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Pinned TruePrice Best Quality Pick Callout (when in CHEAP_TO_MAX view) */}
                {bestSmartPick && sortMode === "CHEAP_TO_MAX" && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FC8019]/40 bg-[#FFF4EC]/75 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[#FC8019]">
                        <Sparkles className="h-3.5 w-3.5" />
                        TruePrice Best Pick (Quality + Budget Fit)
                      </div>
                      <div className="mt-0.5 truncate text-sm font-extrabold text-[#1C1C1C]">
                        {bestSmartPick.restaurantName}{" "}
                        <span className="font-mono text-xs font-semibold text-[#535665]">
                          • {bestSmartPick.restaurantRating.toFixed(1)}★ • Score{" "}
                          {bestSmartPick.score.compositeScore.toFixed(1)}/100
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openCartSheet(bestSmartPick)}
                      className="shrink-0 rounded-xl bg-[#FC8019] px-3.5 py-2 font-mono text-xs font-bold text-white shadow-sm hover:bg-[#E56D0B]"
                    >
                      Load Best Pick • ₹{bestSmartPick.bill.netPayable.toFixed(2)}
                    </button>
                  </div>
                )}

                {/* First Ranked Card */}
                {displayedResults.length > 0 && (
                  <RankedCartCard
                    card={displayedResults[0]}
                    isBestSmartPick={
                      bestSmartPick?.cartCandidateId === displayedResults[0].cartCandidateId
                    }
                  />
                )}

                {/* Side-by-side Swiggy Dineout Walk-In Card */}
                <DineoutAlternativeCard />

                {/* Remaining Ranked Cards */}
                {displayedResults.slice(1).map((card) => (
                  <RankedCartCard
                    key={card.cartCandidateId}
                    card={card}
                    isBestSmartPick={bestSmartPick?.cartCandidateId === card.cartCandidateId}
                  />
                ))}

                {/* Near-Miss Rescue / Zero-Result Drawer */}
                <NearMissDrawer />
              </>
            )}
          </div>

          {/* Engineering Inspector Column */}
          {inspectorOpen && <McpInspectorDrawer />}
        </div>
      </main>

      <AddressPickerModal />
      <CartCheckoutSheet />
      <DineoutBookingModal />
      <OAuthConnectModal />
    </div>
  );
}

export default function App() {
  return (
    <TruePriceProvider>
      <TruePriceWorkspace />
    </TruePriceProvider>
  );
}
