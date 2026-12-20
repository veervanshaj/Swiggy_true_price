import { useState } from "react";
import { AlertCircle, MapPinPlus, X } from "lucide-react";
import type { SwiggyAddressCategory } from "@swiggy-trueprice/shared";
import { useTruePrice } from "../store/useTruePriceStore";

function parseAddressFields(fullAddress: string) {
  const parts = fullAddress
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const postalMatch = fullAddress.match(/\b(\d{5,6})\b/);
  const postalCode = postalMatch ? postalMatch[1] : "140401";
  const addressLine = parts[0] || fullAddress.trim();
  const locality = parts[1] || "Campus Corridor";
  const city =
    parts.find((p) => !/\d{5,6}/.test(p) && p !== addressLine && p !== locality) ||
    parts[2]?.replace(/\d{5,6}/g, "").trim() ||
    "Rajpura";
  return { addressLine, locality, city: city || "Rajpura", postalCode };
}

export function AddressPickerModal() {
  const { addressModalOpen, setAddressModalOpen, addAddress, context } = useTruePrice();

  const [fullAddress, setFullAddress] = useState("");
  const [userName, setUserName] = useState("");
  const [userPhone, setUserPhone] = useState("");
  const [category, setCategory] = useState<SwiggyAddressCategory>("HOME");
  const [tag, setTag] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!addressModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = parseAddressFields(fullAddress);
    setSubmitting(true);
    try {
      await addAddress({
        fullAddress: fullAddress.trim(),
        addressLine: parsed.addressLine,
        locality: parsed.locality,
        city: parsed.city,
        postalCode: parsed.postalCode,
        addressCategory: category,
        addressTag: tag.trim() || undefined,
        userName: userName.trim(),
        userPhone: userPhone.trim()
      });
      setFullAddress("");
      setTag("");
      setAddressModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save address.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#E8EAED] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFF4EC] text-[#FC8019]">
              <MapPinPlus className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#1C1C1C]">
                Add New Swiggy Address
              </h2>
              <p className="text-xs text-[#7E808C]">
                {context.mode === "LIVE_MCP"
                  ? "Geocoded server-side via Swiggy create_address (no lat/lng needed)"
                  : "Sandbox create_address simulation — automatically selects returned addressId"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAddressModalOpen(false)}
            className="rounded-lg p-1 text-[#7E808C] hover:bg-[#F8F9FA]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#E23744]/30 bg-red-50 p-3 text-xs text-[#E23744]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#535665]">
              Full Delivery Address (include landmark &amp; PIN code)
            </label>
            <textarea
              required
              rows={2}
              value={fullAddress}
              onChange={(e) => setFullAddress(e.target.value)}
              placeholder="e.g., Architecture Block Hostel Room 302, Chitkara University, Rajpura, 140401"
              className="mt-1 w-full rounded-xl border border-[#E8EAED] px-3 py-2 text-sm text-[#1C1C1C] outline-none focus:border-[#FC8019]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#535665]">Your Name</label>
              <input
                required
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                placeholder="Aarav Sharma"
                className="mt-1 w-full rounded-xl border border-[#E8EAED] px-3 py-2 text-sm outline-none focus:border-[#FC8019]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#535665]">Phone Number</label>
              <input
                required
                value={userPhone}
                onChange={(e) => setUserPhone(e.target.value)}
                placeholder="+919876543210"
                className="mt-1 w-full rounded-xl border border-[#E8EAED] px-3 py-2 text-sm outline-none focus:border-[#FC8019]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#535665]">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SwiggyAddressCategory)}
                className="mt-1 w-full rounded-xl border border-[#E8EAED] bg-white px-3 py-2 text-sm outline-none focus:border-[#FC8019]"
              >
                <option value="HOME">Home</option>
                <option value="WORK">Work</option>
                <option value="OFFICE">Office</option>
                <option value="FRIENDS_AND_FAMILY">Friends &amp; Family</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#535665]">Optional Tag</label>
              <input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="e.g., Hostel Block B"
                className="mt-1 w-full rounded-xl border border-[#E8EAED] px-3 py-2 text-sm outline-none focus:border-[#FC8019]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddressModalOpen(false)}
              className="rounded-xl border border-[#E8EAED] px-4 py-2 text-xs font-semibold text-[#535665] hover:bg-[#F8F9FA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-[#FC8019] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#E56D0B] disabled:opacity-60"
            >
              {submitting ? "Geocoding & Saving..." : "Save & Select Address"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
