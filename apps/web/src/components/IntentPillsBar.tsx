import { Minus, Plus } from "lucide-react";
import type { DietaryFilter } from "@swiggy-trueprice/shared";
import { useTruePrice } from "../store/useTruePriceStore";

const NEXT_DIETARY: Record<DietaryFilter, DietaryFilter> = {
  VEG: "ANY",
  ANY: "NON_VEG",
  NON_VEG: "VEG"
};

export function IntentPillsBar() {
  const { searchResult, context, updateContext, runSearch } = useTruePrice();

  if (!searchResult) return null;
  const { intent } = searchResult;

  const adjustBudget = (delta: number) => {
    const nextCap = Math.max(60, Math.min(2000, intent.budgetCapInr + delta));
    void runSearch(intent.rawQuery, { ...intent, budgetCapInr: nextCap });
  };

  const cycleDietary = () => {
    const nextDietary = NEXT_DIETARY[intent.dietary];
    void runSearch(intent.rawQuery, { ...intent, dietary: nextDietary });
  };

  const togglePayment = () => {
    const nextPayment = context.paymentMode === "UPI" ? "COD" : "UPI";
    updateContext({ paymentMode: nextPayment }, true);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {intent.items.map((item) => (
        <span
          key={item.id}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E8EAED] bg-white px-3 py-1 text-xs font-semibold text-[#1C1C1C]"
        >
          <span className="capitalize">{item.label}</span>
          <span className="font-mono text-[#7E808C]">×{item.quantity}</span>
        </span>
      ))}

      {/* Budget Cap Pill with +/-20 adjustment */}
      <div className="inline-flex items-center gap-1 rounded-full border border-[#FC8019]/35 bg-[#FFF4EC] px-2 py-1 text-xs font-bold text-[#FC8019]">
        <button
          type="button"
          title="Decrease budget by ₹20"
          onClick={() => adjustBudget(-20)}
          className="rounded-full p-0.5 hover:bg-[#FC8019]/15"
        >
          <Minus className="h-3 w-3" />
        </button>
        <span className="tabular-rupee px-1 font-mono">≤ ₹{intent.budgetCapInr} All-In</span>
        <button
          type="button"
          title="Increase budget by ₹20"
          onClick={() => adjustBudget(20)}
          className="rounded-full p-0.5 hover:bg-[#FC8019]/15"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>

      {/* Dietary Pill */}
      <button
        type="button"
        onClick={cycleDietary}
        title="Click to cycle Veg / Any / Non-Veg"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#E8EAED] bg-white px-3 py-1 text-xs font-semibold text-[#535665] hover:border-[#1BA672]/40"
      >
        <span
          className={`h-2.5 w-2.5 rounded-full ${
            intent.dietary === "VEG"
              ? "bg-[#1BA672]"
              : intent.dietary === "NON_VEG"
              ? "bg-[#E23744]"
              : "bg-amber-400"
          }`}
        />
        {intent.dietary === "VEG" ? "Veg Only" : intent.dietary === "NON_VEG" ? "Non-Veg" : "Any Diet"}
      </button>

      {/* Payment Mode Pill */}
      <button
        type="button"
        onClick={togglePayment}
        title="Switch UPI vs COD coupon compatibility"
        className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-mono text-xs font-semibold transition ${
          context.paymentMode === "UPI"
            ? "border-[#1BA672]/35 bg-[#ECFDF5] text-[#1BA672]"
            : "border-[#E8EAED] bg-white text-[#535665]"
        }`}
      >
        {context.paymentMode}
      </button>
    </div>
  );
}
