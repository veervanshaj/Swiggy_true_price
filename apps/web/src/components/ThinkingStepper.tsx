import { CheckCircle2, Loader2 } from "lucide-react";
import { useTruePrice } from "../store/useTruePriceStore";

export function ThinkingStepper() {
  const { isSearching, steps } = useTruePrice();

  if (!isSearching || steps.length === 0) return null;

  return (
    <div className="rounded-2xl border border-[#FC8019]/25 bg-white p-3.5 shadow-sm">
      <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FC8019]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Running Two-Stage TruePrice Pipeline
      </div>
      <div className="flex flex-wrap gap-2">
        {steps.map((s) => (
          <div
            key={s.step}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#1BA672]/25 bg-[#ECFDF5] px-2.5 py-1 text-xs font-medium text-[#1BA672]"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{s.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
