import { useState } from "react";
import { ChevronDown, ChevronRight, CloudRain, Moon, Sun, Terminal, X } from "lucide-react";
import type { WeatherCondition } from "@swiggy-trueprice/shared";
import { useTruePrice } from "../store/useTruePriceStore";

export function McpInspectorDrawer() {
  const {
    inspectorOpen,
    setInspectorOpen,
    searchResult,
    extraTraceEvents,
    selectedScoreCard,
    context,
    updateContext,
    setOauthModalOpen,
    oauthConnected
  } = useTruePrice();

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  if (!inspectorOpen) return null;

  const allEvents = [...(searchResult?.mcpTrace ?? []), ...extraTraceEvents];

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setWeather = (weather: WeatherCondition) => {
    updateContext({ weatherCondition: weather }, true);
  };

  return (
    <aside className="flex h-fit flex-col gap-3 rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm lg:sticky lg:top-18">
      <div className="flex items-center justify-between border-b border-[#E8EAED] pb-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-[#FC8019]" />
          <h2 className="font-display text-sm font-extrabold text-[#1C1C1C]">
            Live MCP &amp; Score Inspector
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setInspectorOpen(false)}
          className="rounded-lg p-1 text-[#7E808C] hover:bg-[#F8F9FA]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Demo Controls */}
      <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3">
        <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#7E808C]">
          Demo Controls (Live Context)
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "CLEAR", label: "Clear", icon: Sun },
              { id: "RAINY", label: "Rainy", icon: CloudRain },
              { id: "LATE_NIGHT", label: "Late Night", icon: Moon }
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setWeather(id)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                context.weatherCondition === id
                  ? "border-[#5D1049] bg-[#FDF2F8] text-[#5D1049]"
                  : "border-[#E8EAED] bg-white text-[#535665]"
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => updateContext({ swiggyOneActive: !context.swiggyOneActive }, true)}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              context.swiggyOneActive
                ? "border-[#FC8019] bg-[#FFF4EC] text-[#FC8019]"
                : "border-[#E8EAED] bg-white text-[#535665]"
            }`}
          >
            Swiggy One: {context.swiggyOneActive ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            onClick={() => updateContext({ ecoSaverEnabled: !context.ecoSaverEnabled }, true)}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              context.ecoSaverEnabled
                ? "border-[#1BA672] bg-[#ECFDF5] text-[#1BA672]"
                : "border-[#E8EAED] bg-white text-[#535665]"
            }`}
          >
            Eco Saver: {context.ecoSaverEnabled ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            onClick={() => updateContext({ studentRewardsVerified: !context.studentRewardsVerified }, true)}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              context.studentRewardsVerified
                ? "border-[#1BA672] bg-[#ECFDF5] text-[#1BA672]"
                : "border-[#E8EAED] bg-white text-[#535665]"
            }`}
          >
            Student Rewards: {context.studentRewardsVerified ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            onClick={() => {
              if (context.mode === "SANDBOX" && !oauthConnected) {
                setOauthModalOpen(true);
              } else {
                updateContext({ mode: context.mode === "SANDBOX" ? "LIVE_MCP" : "SANDBOX" }, true);
              }
            }}
            className="rounded-full border border-[#E8EAED] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1C1C1C]"
          >
            Mode: {context.mode === "SANDBOX" ? "LOCAL_MCP" : "LIVE_SWIGGY"}
          </button>
        </div>

        {/* Live MCP Auto-Verify Top N (defaults to 0 to protect rate limits) */}
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#E8EAED] pt-2 text-[11px]">
          <span
            title="Calls update_food_cart + fetch_food_coupons + get_food_cart automatically for top N live results. Default 0 protects Swiggy MCP rate limits."
            className="font-semibold text-[#535665]"
          >
            Auto-Verify Top N (Live):
          </span>
          <div className="inline-flex items-center gap-0.5 rounded-full border border-[#E8EAED] bg-white p-0.5">
            {([0, 1, 2] as const).map((n) => (
              <button
                key={n}
                type="button"
                title={
                  n === 0
                    ? "Recommended: 0 extra cart probes per search (rate-limit safe)"
                    : `Probes top ${n} live cart(s) — uses extra Swiggy MCP quota & replaces active cart`
                }
                onClick={() => updateContext({ autoVerifyTopN: n }, false)}
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                  context.autoVerifyTopN === n
                    ? n === 0
                      ? "bg-[#1BA672] text-white"
                      : "bg-[#FC8019] text-white"
                    : "text-[#7E808C] hover:text-[#1C1C1C]"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        {context.mode === "LIVE_MCP" && context.autoVerifyTopN > 0 && (
          <p className="mt-1 text-[10px] text-amber-800">
            Warning: autoVerifyTopN={context.autoVerifyTopN} mutates your real Swiggy cart &amp; uses extra gateway quota per search.
          </p>
        )}
      </div>

      {/* Composite Score Math Breakdown */}
      {selectedScoreCard && (
        <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#7E808C]">
              Score Breakdown • {selectedScoreCard.restaurantName}
            </span>
            <span className="font-mono text-xs font-extrabold text-[#FC8019]">
              {selectedScoreCard.score.compositeScore.toFixed(1)}/100
            </span>
          </div>
          <div className="mt-2 space-y-1.5 text-[11px]">
            {[
              { label: "Quality (50%)", val: selectedScoreCard.score.qualityScore, color: "bg-[#FC8019]" },
              { label: "Budget Fit (30%)", val: selectedScoreCard.score.budgetUtilizationScore, color: "bg-[#1BA672]" },
              { label: "Discount Eff (20%)", val: selectedScoreCard.score.discountEfficiencyScore, color: "bg-[#5D1049]" }
            ].map((bar) => (
              <div key={bar.label}>
                <div className="flex justify-between font-medium text-[#535665]">
                  <span>{bar.label}</span>
                  <span className="font-mono font-bold text-[#1C1C1C]">{bar.val.toFixed(1)}</span>
                </div>
                <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E8EAED]">
                  <div className={`h-full ${bar.color}`} style={{ width: `${Math.min(100, bar.val)}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2 font-mono text-[10px] text-[#7E808C]">
            Bayesian Rating: {selectedScoreCard.score.bayesianRating.toFixed(2)}★ (from{" "}
            {selectedScoreCard.restaurantRating.toFixed(1)}★ / {selectedScoreCard.ratingCount})
          </div>
        </div>
      )}

      {/* MCP Tool Trace Stream */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#7E808C]">
            MCP JSON-RPC Tool Calls ({allEvents.length})
          </span>
          {searchResult && (
            <span className="font-mono text-[10px] font-semibold text-[#1BA672]">
              {searchResult.meta.totalDurationMs}ms total
            </span>
          )}
        </div>

        <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
          {allEvents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E8EAED] p-4 text-center text-xs text-[#7E808C]">
              Run a search or click Load Pre-Built Cart to inspect MCP calls.
            </div>
          ) : (
            allEvents.map((ev) => {
              const isOpen = Boolean(expandedIds[ev.id]);
              return (
                <div
                  key={ev.id}
                  className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-2.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => toggleExpand(ev.id)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#7E808C]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#7E808C]" />
                      )}
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                          ev.server === "swiggy-dineout"
                            ? "bg-[#FDF2F8] text-[#5D1049]"
                            : ev.server === "swiggy-food"
                            ? "bg-[#FFF4EC] text-[#FC8019]"
                            : "bg-[#ECFDF5] text-[#1BA672]"
                        }`}
                      >
                        {ev.server}
                      </span>
                      <span className="truncate font-mono font-bold text-[#1C1C1C]">
                        {ev.toolName}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-[#7E808C]">
                      {ev.durationMs}ms
                    </span>
                  </button>
                  <p className="mt-1 pl-5 text-[11px] text-[#535665]">{ev.summary}</p>
                  {isOpen && (
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-[#1C1C1C] p-2 font-mono text-[10px] text-emerald-300">
                      {JSON.stringify(
                        { args: ev.argsPreview, result: ev.resultPreview },
                        null,
                        2
                      )}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
}
