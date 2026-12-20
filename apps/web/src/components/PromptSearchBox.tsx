import { Search, Sparkles } from "lucide-react";
import { useTruePrice } from "../store/useTruePriceStore";

const QUICK_CHIPS = [
  { emoji: "🍕", label: "Veg pizza & fries under ₹200", query: "veg pizza and fries under ₹200" },
  { emoji: "🍗", label: "Chicken biryani & coke under ₹220", query: "chicken biryani and coke under ₹220" },
  { emoji: "🌯", label: "Paneer roll & cold coffee under ₹160", query: "paneer roll and cold coffee under ₹160" },
  { emoji: "🍔", label: "2 veg burgers & fries under ₹250", query: "2 veg burgers and fries under ₹250" },
  { emoji: "🌯", label: "Roll & pizza under ₹250", query: "roll and pizza under ₹250" },
  { emoji: "🍣", label: "Sushi & matcha under ₹150", query: "sushi and matcha under ₹150" }
];

export function PromptSearchBox() {
  const { query, setQuery, runSearch, isSearching } = useTruePrice();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  return (
    <section className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-extrabold tracking-tight text-[#1C1C1C] sm:text-xl">
          Tell us what you&apos;re craving &amp; your final budget.
        </h1>
        <span className="hidden items-center gap-1 rounded-full bg-[#FFF4EC] px-2.5 py-1 text-[11px] font-semibold text-[#FC8019] sm:inline-flex">
          <Sparkles className="h-3 w-3" />
          All-In Checkout Math
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 rounded-md bg-[#FFF4EC] px-2 py-0.5 font-mono text-xs font-bold text-[#FC8019]">
            ₹
          </span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Try "veg pizza and fries under ₹200"'
            className="w-full rounded-xl border border-[#E8EAED] bg-[#F8F9FA] py-3 pl-11 pr-4 text-sm font-medium text-[#1C1C1C] outline-none transition focus:border-[#FC8019] focus:bg-white focus:ring-2 focus:ring-[#FC8019]/15"
          />
        </div>

        <button
          type="submit"
          disabled={isSearching || !query.trim()}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FC8019] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#E56D0B] disabled:opacity-60"
        >
          <Search className="h-4 w-4" />
          {isSearching ? "Checking..." : "Find TruePrice"}
        </button>
      </form>

      {/* 5 Quick-Prompt Chips */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {QUICK_CHIPS.map((chip) => {
          const active = query.trim().toLowerCase() === chip.query.toLowerCase();
          return (
            <button
              key={chip.query}
              type="button"
              onClick={() => void runSearch(chip.query)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                active
                  ? "border-[#FC8019] bg-[#FFF4EC] text-[#FC8019]"
                  : "border-[#E8EAED] bg-[#F8F9FA] text-[#535665] hover:border-[#FC8019]/40 hover:bg-white"
              }`}
            >
              <span>{chip.emoji}</span>
              <span>{chip.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
