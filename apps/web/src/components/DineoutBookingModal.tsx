import { useEffect, useState } from "react";
import { CalendarCheck, CheckCircle2, Loader2, Users, X } from "lucide-react";
import type { DineoutSlot } from "@swiggy-trueprice/shared";
import { bookDineoutSlot, fetchDineoutSlots } from "../api/client";
import { useTruePrice } from "../store/useTruePriceStore";

export function DineoutBookingModal() {
  const { dineoutModalCard, closeDineoutModal, context, appendTraceEvents } = useTruePrice();

  const [slots, setSlots] = useState<DineoutSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<DineoutSlot | null>(null);
  const [guestCount, setGuestCount] = useState(2);
  const [loading, setLoading] = useState(false);
  const [booking, setBooking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bookedResult, setBookedResult] = useState<{ orderId: string; status: string } | null>(null);

  useEffect(() => {
    if (!dineoutModalCard) {
      setSlots([]);
      setSelectedSlot(null);
      setBookedResult(null);
      setConfirmed(false);
      setErrorMsg(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await fetchDineoutSlots({
          restaurantId: dineoutModalCard.restaurantId,
          lat: context.latitude,
          lng: context.longitude,
          mode: context.mode
        });
        if (cancelled) return;
        setSlots(res.slots);
        setSelectedSlot(res.slots[0] ?? null);
        appendTraceEvents(res.mcpTrace);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to fetch slots");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [appendTraceEvents, context.latitude, context.longitude, context.mode, dineoutModalCard]);

  if (!dineoutModalCard) return null;

  const handleBook = async () => {
    if (!selectedSlot || !confirmed) return;
    setBooking(true);
    setErrorMsg(null);
    try {
      const res = await bookDineoutSlot({
        restaurantId: dineoutModalCard.restaurantId,
        restaurantName: dineoutModalCard.restaurantName,
        slotId: selectedSlot.slotId,
        itemId: selectedSlot.itemId,
        reservationTime: selectedSlot.reservationTime,
        guestCount,
        latitude: context.latitude,
        longitude: context.longitude,
        mode: context.mode
      });
      setBookedResult({ orderId: res.orderId, status: res.status });
      appendTraceEvents(res.mcpTrace);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Booking failed");
    } finally {
      setBooking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#5D1049]/25 bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FDF2F8] px-2.5 py-0.5 text-[11px] font-bold text-[#5D1049]">
              <CalendarCheck className="h-3.5 w-3.5" />
              Swiggy Dineout Free Slot
            </span>
            <h2 className="mt-1 font-display text-lg font-extrabold text-[#1C1C1C]">
              {dineoutModalCard.restaurantName}
            </h2>
            <p className="text-xs text-[#535665]">{dineoutModalCard.dineoutOfferTitle}</p>
          </div>
          <button
            type="button"
            onClick={closeDineoutModal}
            className="rounded-lg p-1 text-[#7E808C] hover:bg-[#F8F9FA]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading && (
          <div className="flex items-center justify-center py-8 text-xs text-[#535665]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#5D1049]" />
            Checking live Dineout slots...
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-[#E23744]">{errorMsg}</div>
        )}

        {bookedResult ? (
          <div className="mt-4 rounded-2xl border border-[#1BA672]/35 bg-[#ECFDF5] p-5 text-center">
            <CheckCircle2 className="mx-auto h-9 w-9 text-[#1BA672]" />
            <h3 className="mt-2 font-display text-base font-extrabold text-[#1C1C1C]">
              Table Reserved!
            </h3>
            <p className="mt-1 text-xs text-[#535665]">
              Booking ID: <strong className="font-mono">{bookedResult.orderId}</strong> •{" "}
              {selectedSlot?.displayTime} ({guestCount} guests)
            </p>
          </div>
        ) : (
          !loading && (
            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-[#535665]">
                  <Users className="h-3.5 w-3.5 text-[#5D1049]" />
                  Guests
                </label>
                <div className="flex gap-2">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setGuestCount(n)}
                      className={`flex-1 rounded-xl border py-1.5 font-mono text-xs font-bold ${
                        guestCount === n
                          ? "border-[#5D1049] bg-[#FDF2F8] text-[#5D1049]"
                          : "border-[#E8EAED] text-[#535665]"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs font-bold text-[#535665]">Available Free Slots</div>
                {slots.length === 0 ? (
                  <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs text-[#535665]">
                    No free walk-in table slots are currently available for today. Try checking the venue in the Swiggy app.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {slots.map((slot) => (
                      <button
                        key={slot.slotId}
                        type="button"
                        onClick={() => setSelectedSlot(slot)}
                        className={`rounded-xl border px-3 py-2 text-left transition ${
                          selectedSlot?.slotId === slot.slotId
                            ? "border-[#5D1049] bg-[#FDF2F8] text-[#5D1049]"
                            : "border-[#E8EAED] text-[#1C1C1C]"
                        }`}
                      >
                        <div className="font-mono text-xs font-bold">{slot.displayTime}</div>
                        <div className="text-[10px] text-[#1BA672]">
                          Free • {slot.availableInventory} tables left
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs text-[#1C1C1C]">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#5D1049]"
                />
                <span>
                  Confirm table booking at <strong>{dineoutModalCard.restaurantName}</strong> for{" "}
                  <strong>{selectedSlot?.displayTime ?? "selected slot"}</strong>.
                </span>
              </label>

              <button
                type="button"
                disabled={!selectedSlot || !confirmed || booking}
                onClick={() => void handleBook()}
                className="w-full rounded-xl bg-[#5D1049] py-2.5 text-xs font-bold text-white hover:bg-[#470B38] disabled:opacity-50"
              >
                {booking ? "Confirming..." : "Confirm Free Table Booking"}
              </button>
            </div>
          )
        )}
      </div>
    </div>
  );
}
