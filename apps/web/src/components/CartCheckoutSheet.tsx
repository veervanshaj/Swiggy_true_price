import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  Layers,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  X
} from "lucide-react";
import type { FoodOrderSummary, PaymentMethodOption } from "@swiggy-trueprice/shared";
import {
  confirmFoodOrder,
  fetchPaymentOptions,
  fetchRecentFoodOrders,
  loadPreBuiltCart,
  type CartLoadResponse
} from "../api/client";
import { useTruePrice } from "../store/useTruePriceStore";
import { BillBreakdownAccordion } from "./BillBreakdownAccordion";

interface LegOutcome {
  legIndex: number;
  restaurantName: string;
  status: "CONFIRMED" | "SKIPPED";
  orderId?: string;
  paidAmount: number;
}

const SANDBOX_DEFAULT_METHODS: PaymentMethodOption[] = [
  {
    id: "upi_default",
    groupName: "UPI",
    displayName: "UPI Instant Pay",
    kind: "qr",
    paymentMethodParam: "UPI",
    generateUPIQR: true,
    enabled: true
  },
  {
    id: "cod_default",
    groupName: "COD",
    displayName: "Cash on Delivery",
    kind: "cod",
    paymentMethodParam: "Cash",
    enabled: true
  }
];

export function CartCheckoutSheet() {
  const {
    cartSheetCard,
    closeCartSheet,
    context,
    searchResult,
    appendTraceEvents,
    setOauthModalOpen
  } = useTruePrice();

  const [activeLegIndex, setActiveLegIndex] = useState(0);
  const [legOutcomes, setLegOutcomes] = useState<LegOutcome[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedCart, setLoadedCart] = useState<CartLoadResponse | null>(null);
  const [paymentOptions, setPaymentOptions] = useState<PaymentMethodOption[]>(SANDBOX_DEFAULT_METHODS);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string>(
    context.paymentMode === "COD" ? "cod_default" : "upi_default"
  );
  const [confirmedCheckbox, setConfirmedCheckbox] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [orderFailedAmbiguous, setOrderFailedAmbiguous] = useState(false);
  const [checkingOrders, setCheckingOrders] = useState(false);
  const [recentOrders, setRecentOrders] = useState<FoodOrderSummary[] | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(300);

  const legs = cartSheetCard?.legs ?? [];
  const activeLeg = legs[activeLegIndex] ?? null;
  const totalBudgetCap = searchResult?.intent.budgetCapInr ?? cartSheetCard?.bill.netPayable ?? 0;
  const spentSoFar = legOutcomes.reduce((sum, o) => sum + o.paidAmount, 0);
  const remainingBudget = Math.max(0, Math.round((totalBudgetCap - spentSoFar) * 100) / 100);
  const allLegsDone = cartSheetCard !== null && activeLegIndex >= legs.length;

  useEffect(() => {
    setActiveLegIndex(0);
    setLegOutcomes([]);
    setLoadedCart(null);
    setLoadError(null);
    setConfirmedCheckbox(false);
    setOrderFailedAmbiguous(false);
    setRecentOrders(null);
  }, [cartSheetCard]);

  // Sequentially load the active leg inside CartSessionLock
  useEffect(() => {
    if (!cartSheetCard || !activeLeg) {
      setLoadedCart(null);
      return;
    }

    if (context.mode === "LIVE_MCP" && !context.addressId) {
      setLoading(false);
      setLoadedCart(null);
      setLoadError("Select or create a saved Swiggy delivery address before loading a live cart.");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setLoadedCart(null);
    setConfirmedCheckbox(false);
    setOrderFailedAmbiguous(false);
    setRecentOrders(null);

    (async () => {
      try {
        const res = await loadPreBuiltCart({
          cartCandidateId: `${cartSheetCard.cartCandidateId}_leg_${activeLeg.legIndex}`,
          restaurantId: activeLeg.restaurantId,
          restaurantName: activeLeg.restaurantName,
          items: activeLeg.items,
          couponCode: activeLeg.appliedCoupon?.code ?? null,
          estimatedNetPayable: activeLeg.bill.netPayable,
          distanceKm: activeLeg.distanceKm,
          packagingFee: activeLeg.bill.packagingFee,
          deliveryFeeBase: activeLeg.bill.deliveryFeeBase,
          context
        });
        if (cancelled) return;
        setLoadedCart(res);
        appendTraceEvents(res.mcpTrace);
        const expiryMs = new Date(res.priceLockExpiresAt).getTime();
        setSecondsLeft(Math.max(0, Math.floor((expiryMs - Date.now()) / 1000)));

        // Fetch live payment options for the loaded cart (non-blocking fallback to Sandbox list)
        try {
          const payRes = await fetchPaymentOptions({
            mode: context.mode,
            addressId: context.addressId
          });
          if (!cancelled && payRes.allMethods.length > 0) {
            setPaymentOptions(payRes.allMethods);
            const preferred =
              payRes.allMethods.find((m) =>
                context.paymentMode === "COD"
                  ? m.paymentMethodParam === "Cash"
                  : m.paymentMethodParam === "UPI"
              ) ?? payRes.allMethods[0];
            setSelectedPaymentId(preferred.id);
            appendTraceEvents(payRes.mcpTrace);
          }
        } catch {
          if (!cancelled) {
            setPaymentOptions(context.mode === "LIVE_MCP" ? [] : SANDBOX_DEFAULT_METHODS);
          }
        }
      } catch (err) {
        if (cancelled) return;
        const e = err as Error & { code?: string };
        if (e.code === "AUTH_REQUIRED") {
          setOauthModalOpen(true);
        }
        setLoadError(e.message || "Failed to load this store leg.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeLeg, appendTraceEvents, cartSheetCard, context, setOauthModalOpen]);

  useEffect(() => {
    if (!loadedCart) return;
    const timer = setInterval(() => {
      const expiryMs = new Date(loadedCart.priceLockExpiresAt).getTime();
      setSecondsLeft(Math.max(0, Math.floor((expiryMs - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [loadedCart]);

  if (!cartSheetCard) return null;

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, "0");
  // Strictly evaluate ₹1,000 safety cap PER LEG
  const overSafetyCap = (loadedCart?.bill.netPayable ?? 0) > 1000;
  const exceedsRemainingBudget =
    cartSheetCard.isSplitCart &&
    loadedCart !== null &&
    loadedCart.bill.netPayable > remainingBudget + 0.01;
  const selectedPayment =
    paymentOptions.find((m) => m.id === selectedPaymentId) ?? paymentOptions[0] ?? null;

  const handleCheckRecentOrders = async () => {
    setCheckingOrders(true);
    try {
      const res = await fetchRecentFoodOrders({
        mode: context.mode,
        addressId: context.addressId,
        orderCount: 5
      });
      setRecentOrders(res.orders);
      appendTraceEvents(res.mcpTrace);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not check recent orders.");
    } finally {
      setCheckingOrders(false);
    }
  };

  const handleConfirmLeg = async () => {
    if (!loadedCart || !activeLeg || !confirmedCheckbox || overSafetyCap || !selectedPayment) return;
    if (context.mode === "LIVE_MCP" && !context.addressId) {
      setLoadError("Select a saved Swiggy delivery address before placing a live order.");
      return;
    }

    setPlacing(true);
    setLoadError(null);
    setOrderFailedAmbiguous(false);
    try {
      const res = await confirmFoodOrder({
        addressId: context.addressId ?? "addr_campus_gate_1",
        paymentMethod: selectedPayment.paymentMethodParam,
        intentApp: selectedPayment.intentApp,
        generateUPIQR: selectedPayment.generateUPIQR,
        expectedTotal: loadedCart.bill.netPayable,
        context
      });
      appendTraceEvents(res.mcpTrace);
      setLegOutcomes((prev) => [
        ...prev,
        {
          legIndex: activeLeg.legIndex,
          restaurantName: activeLeg.restaurantName,
          status: "CONFIRMED",
          orderId: res.orderId,
          paidAmount: loadedCart.bill.netPayable
        }
      ]);
      setActiveLegIndex((idx) => idx + 1);
    } catch (err) {
      const e = err as Error & { status?: number };
      setLoadError(e.message || "Order submission failed.");
      // Check-before-retry recovery for non-idempotent place_food_order
      if (!e.status || e.status >= 500 || /timeout|network|fetch failed/i.test(e.message)) {
        setOrderFailedAmbiguous(true);
      } else if (context.mode === "LIVE_MCP") {
        setOrderFailedAmbiguous(true);
      }
    } finally {
      setPlacing(false);
    }
  };

  const handleSkipLeg = () => {
    if (!activeLeg) return;
    setLegOutcomes((prev) => [
      ...prev,
      {
        legIndex: activeLeg.legIndex,
        restaurantName: activeLeg.restaurantName,
        status: "SKIPPED",
        paidAmount: 0
      }
    ]);
    setActiveLegIndex((idx) => idx + 1);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45">
      <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8EAED] px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {cartSheetCard.isSplitCart ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                  <Layers className="h-3.5 w-3.5" />
                  Sequential Checkout • Leg {Math.min(activeLegIndex + 1, legs.length)} of{" "}
                  {legs.length}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#1BA672]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Live Cart Verified
                </span>
              )}

              {loadedCart && !allLegsDone && (
                <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[#535665]">
                  <Clock className="h-3.5 w-3.5 text-[#FC8019]" />
                  Lock {mins}:{secs}
                </span>
              )}
            </div>

            <h2 className="mt-1 font-display text-lg font-extrabold text-[#1C1C1C]">
              {allLegsDone
                ? "Checkout Summary"
                : activeLeg?.restaurantName ?? cartSheetCard.restaurantName}
            </h2>
          </div>

          <button
            type="button"
            onClick={closeCartSheet}
            className="rounded-lg p-1.5 text-[#7E808C] hover:bg-[#F8F9FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Multi-Leg Progress & Remaining Budget Banner */}
        {cartSheetCard.isSplitCart && (
          <div className="border-b border-[#E8EAED] bg-[#F8F9FA] px-5 py-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#535665]">
                Swiggy holds 1 restaurant cart at a time — legs verify &amp; order sequentially.
              </span>
              <span className="tabular-rupee font-mono font-bold text-[#1C1C1C]">
                Remaining cap: ₹{remainingBudget.toFixed(2)}
              </span>
            </div>
            <div className="mt-2 flex gap-1.5">
              {legs.map((leg, idx) => {
                const outcome = legOutcomes.find((o) => o.legIndex === leg.legIndex);
                const active = idx === activeLegIndex;
                return (
                  <div
                    key={leg.restaurantId}
                    className={`flex-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      outcome?.status === "CONFIRMED"
                        ? "border-[#1BA672]/40 bg-[#ECFDF5] text-[#1BA672]"
                        : outcome?.status === "SKIPPED"
                        ? "border-[#E8EAED] bg-slate-100 text-[#7E808C] line-through"
                        : active
                        ? "border-[#FC8019] bg-[#FFF4EC] text-[#FC8019]"
                        : "border-[#E8EAED] bg-white text-[#7E808C]"
                    }`}
                  >
                    Leg {idx + 1}: {leg.restaurantName.split(" ")[0]}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {allLegsDone ? (
            <div className="space-y-3">
              <div className="rounded-2xl border border-[#1BA672]/35 bg-[#ECFDF5] p-5 text-center">
                <CheckCircle2 className="mx-auto h-10 w-10 text-[#1BA672]" />
                <h3 className="mt-2 font-display text-lg font-extrabold text-[#1C1C1C]">
                  {legOutcomes.some((o) => o.status === "CONFIRMED")
                    ? "Checkout Complete!"
                    : "All Legs Skipped"}
                </h3>
                <p className="mt-1 font-mono text-xs text-[#535665]">
                  Total Paid: <strong>₹{spentSoFar.toFixed(2)}</strong> / ₹{totalBudgetCap} cap
                </p>
              </div>

              {legOutcomes.map((o) => (
                <div
                  key={o.legIndex}
                  className="flex items-center justify-between rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-[#1C1C1C]">
                      Leg {o.legIndex + 1}: {o.restaurantName}
                    </div>
                    <div className="font-mono text-[11px] text-[#535665]">
                      {o.status === "CONFIRMED" ? `Order ID: ${o.orderId}` : "Skipped by user"}
                    </div>
                  </div>
                  <span className="tabular-rupee font-mono font-bold text-[#1BA672]">
                    {o.status === "CONFIRMED" ? `₹${o.paidAmount.toFixed(2)}` : "₹0.00"}
                  </span>
                </div>
              ))}
            </div>
          ) : loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-[#FC8019]" />
              <p className="mt-3 text-sm font-semibold text-[#1C1C1C]">
                Acquiring CartSessionLock for {activeLeg?.restaurantName}...
              </p>
              <p className="mt-1 font-mono text-xs text-[#7E808C]">
                update_food_cart → fetch_food_coupons → apply_food_coupon → get_food_cart
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {loadError && (
                <div className="space-y-2 rounded-xl border border-[#E23744]/30 bg-red-50 p-3 text-xs text-[#E23744]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{loadError}</span>
                  </div>
                  {orderFailedAmbiguous && (
                    <div className="pt-1">
                      <p className="mb-2 text-[11px] text-[#535665]">
                        Do not blindly retry <code className="font-mono">place_food_order</code> — check recent orders first to avoid duplicates.
                      </p>
                      <button
                        type="button"
                        disabled={checkingOrders}
                        onClick={() => void handleCheckRecentOrders()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E23744]/40 bg-white px-3 py-1.5 text-xs font-bold text-[#1C1C1C] hover:bg-red-50 disabled:opacity-50"
                      >
                        <History className="h-3.5 w-3.5 text-[#E23744]" />
                        {checkingOrders ? "Checking Orders..." : "Check Recent Orders"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {recentOrders && (
                <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs">
                  <div className="mb-1.5 font-bold text-[#1C1C1C]">
                    Recent Orders ({recentOrders.length})
                  </div>
                  {recentOrders.length === 0 ? (
                    <p className="text-[11px] text-[#535665]">No recent food orders returned.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {recentOrders.map((o) => (
                        <div
                          key={o.orderId}
                          className="flex items-center justify-between rounded-lg border border-[#E8EAED] bg-white px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-bold text-[#1C1C1C]">
                              {o.restaurantName} • {o.orderStatus}
                            </div>
                            <div className="truncate font-mono text-[10px] text-[#7E808C]">
                              #{o.orderId} • {o.orderedTime}
                            </div>
                          </div>
                          <span className="ml-2 shrink-0 font-mono font-bold text-[#1BA672]">
                            {o.orderTotal}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {loadedCart && (
                <>
                  {loadedCart.modifierIssue && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div>
                        <div className="font-bold">Customization Required</div>
                        <p className="mt-0.5 text-[11px]">{loadedCart.modifierIssue}</p>
                      </div>
                    </div>
                  )}

                  {loadedCart.priceDeltaInr !== 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900">
                      Live cart total changed by{" "}
                      <strong className="font-mono">
                        {loadedCart.priceDeltaInr > 0 ? "+" : ""}₹
                        {loadedCart.priceDeltaInr.toFixed(2)}
                      </strong>{" "}
                      vs initial estimate.
                    </div>
                  )}

                  {exceedsRemainingBudget && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <span>
                        This leg (₹{loadedCart.bill.netPayable.toFixed(2)}) exceeds your remaining
                        budget (₹{remainingBudget.toFixed(2)}). You can skip this leg or proceed.
                      </span>
                    </div>
                  )}

                  <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3">
                    <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#7E808C]">
                      Loaded Cart Items
                    </div>
                    <div className="space-y-1.5">
                      {loadedCart.items.map((item) => (
                        <div key={item.menuItemId} className="flex justify-between text-xs font-medium">
                          <span>
                            {item.quantity}× {item.name}
                            {item.variationLabel && (
                              <span className="ml-1 text-[10px] text-[#7E808C]">
                                ({item.variationLabel})
                              </span>
                            )}
                          </span>
                          <span className="tabular-rupee font-mono">
                            ₹{(item.unitPrice * item.quantity).toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <BillBreakdownAccordion
                    bill={loadedCart.bill}
                    appliedCoupon={loadedCart.appliedCoupon}
                  />

                  <div>
                    <div className="mb-1.5 text-xs font-bold text-[#535665]">
                      Payment Method {context.mode === "LIVE_MCP" ? "(Live Swiggy Options)" : ""}
                    </div>
                    {paymentOptions.length === 0 ? (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                        Swiggy returned no live payment methods for this cart yet. Refresh cart or complete checkout in the Swiggy app.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {paymentOptions.map((method) => (
                          <button
                            key={method.id}
                            type="button"
                            onClick={() => setSelectedPaymentId(method.id)}
                            className={`rounded-xl border px-2 py-2 text-xs font-bold transition ${
                              selectedPayment?.id === method.id
                                ? "border-[#FC8019] bg-[#FFF4EC] text-[#FC8019]"
                                : "border-[#E8EAED] text-[#535665]"
                            }`}
                          >
                            {method.displayName}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {overSafetyCap && (
                    <div className="flex items-start gap-2 rounded-xl border border-[#E23744]/40 bg-red-50 p-3 text-xs text-[#E23744]">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Builders Club ₹1,000 Safety Cap prevents placing any single store order
                        above ₹1,000.00.
                      </span>
                    </div>
                  )}

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs text-[#1C1C1C]">
                    <input
                      type="checkbox"
                      checked={confirmedCheckbox}
                      onChange={(e) => setConfirmedCheckbox(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#FC8019]"
                    />
                    <span>
                      I confirm placing{" "}
                      {cartSheetCard.isSplitCart
                        ? `Leg ${activeLegIndex + 1}/${legs.length} (${activeLeg?.restaurantName})`
                        : `this ${context.mode === "LIVE_MCP" ? "REAL Swiggy" : "Sandbox"} order`}{" "}
                      for{" "}
                      <strong className="font-mono text-[#1BA672]">
                        ₹{loadedCart.bill.netPayable.toFixed(2)}
                      </strong>{" "}
                      (zero auto-retries).
                    </span>
                  </label>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {!allLegsDone && !loading && (
          <div className="space-y-2 border-t border-[#E8EAED] p-5">
            {loadedCart && (
              <button
                type="button"
                disabled={!confirmedCheckbox || placing || overSafetyCap || !selectedPayment}
                onClick={() => void handleConfirmLeg()}
                className="w-full rounded-xl bg-[#FC8019] py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#E56D0B] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {placing
                  ? "Submitting Order..."
                  : cartSheetCard.isSplitCart
                  ? `Confirm Leg ${activeLegIndex + 1}/${legs.length} • ₹${loadedCart.bill.netPayable.toFixed(2)}`
                  : context.mode === "LIVE_MCP"
                  ? `Confirm Real Swiggy Order • ₹${loadedCart.bill.netPayable.toFixed(2)}`
                  : `Simulate Instant Checkout • ₹${loadedCart.bill.netPayable.toFixed(2)}`}
              </button>
            )}

            {cartSheetCard.isSplitCart && (
              <button
                type="button"
                onClick={handleSkipLeg}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E8EAED] py-2 text-xs font-semibold text-[#535665] hover:bg-[#F8F9FA]"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Skip Leg {activeLegIndex + 1} ({activeLeg?.restaurantName})
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
