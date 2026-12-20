import type { AppliedCouponInfo, BillBreakdown, CartLeg } from "@swiggy-trueprice/shared";

interface BillBreakdownAccordionProps {
  bill: BillBreakdown;
  appliedCoupon: AppliedCouponInfo | null;
  legs?: CartLeg[];
}

function SingleBillRows({
  bill,
  appliedCoupon,
  totalLabel = "Net Payable Total"
}: {
  bill: BillBreakdown;
  appliedCoupon: AppliedCouponInfo | null;
  totalLabel?: string;
}) {
  return (
    <div className="space-y-1.5 text-[#535665]">
      <div className="flex justify-between">
        <span>Item Subtotal</span>
        <span className="tabular-rupee font-mono font-medium text-[#1C1C1C]">
          ₹{bill.itemSubtotal.toFixed(2)}
        </span>
      </div>

      <div className="flex justify-between">
        <span>Restaurant Packaging</span>
        <span className="tabular-rupee font-mono">₹{bill.packagingFee.toFixed(2)}</span>
      </div>

      <div className="flex justify-between">
        <span>
          Delivery Fee{" "}
          {bill.swiggyOneWaiver > 0 ? (
            <span className="ml-1 rounded bg-[#FFF4EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#FC8019]">
              Swiggy One (-₹{bill.swiggyOneWaiver.toFixed(0)})
            </span>
          ) : bill.ecoSaverDiscount > 0 ? (
            <span className="ml-1 rounded bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-semibold text-[#1BA672]">
              Eco Saver (-₹{bill.ecoSaverDiscount.toFixed(0)})
            </span>
          ) : null}
        </span>
        <span className="tabular-rupee font-mono">
          {bill.deliveryFeeBase > bill.netDeliveryFee && (
            <span className="mr-1.5 text-[#7E808C] line-through">
              ₹{bill.deliveryFeeBase.toFixed(0)}
            </span>
          )}
          ₹{bill.netDeliveryFee.toFixed(2)}
        </span>
      </div>

      <div className="flex justify-between">
        <span>Platform Fee</span>
        <span className="tabular-rupee font-mono">₹{bill.platformFee.toFixed(2)}</span>
      </div>

      <div className="flex justify-between">
        <span>
          Taxes &amp; GST{" "}
          <span className="text-[10px] text-[#7E808C]">
            (5% Food ₹{bill.foodGst.toFixed(2)} + 18% Fees ₹
            {(bill.platformGst + bill.deliveryGst).toFixed(2)})
          </span>
        </span>
        <span className="tabular-rupee font-mono">₹{bill.totalTaxes.toFixed(2)}</span>
      </div>

      {appliedCoupon && bill.couponDiscount > 0 && (
        <div className="flex justify-between font-semibold text-[#1BA672]">
          <span>Coupon Applied ({appliedCoupon.code})</span>
          <span className="tabular-rupee font-mono">-₹{bill.couponDiscount.toFixed(2)}</span>
        </div>
      )}

      {!appliedCoupon && bill.couponDiscount > 0 && (
        <div className="flex justify-between font-semibold text-[#1BA672]">
          <span>Combined Store Coupons</span>
          <span className="tabular-rupee font-mono">-₹{bill.couponDiscount.toFixed(2)}</span>
        </div>
      )}

      <div className="my-1.5 border-t border-dashed border-[#D5D8DC]" />

      <div className="flex justify-between text-sm font-bold text-[#1C1C1C]">
        <span>{totalLabel}</span>
        <span className="tabular-rupee font-mono text-[#1BA672]">
          ₹{bill.netPayable.toFixed(2)}
        </span>
      </div>
    </div>
  );
}

export function BillBreakdownAccordion({ bill, appliedCoupon, legs }: BillBreakdownAccordionProps) {
  const isSplit = legs && legs.length > 1;

  return (
    <div className="mt-3 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs">
      {isSplit ? (
        <div className="space-y-3">
          {legs.map((leg, i) => (
            <div key={leg.restaurantId} className="rounded-lg border border-[#E8EAED] bg-white p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-[#1C1C1C]">
                <span>
                  Store {i + 1}/{legs.length}: {leg.restaurantName}
                </span>
                <span className="font-mono text-[#7E808C]">{leg.etaMins}m</span>
              </div>
              <SingleBillRows
                bill={leg.bill}
                appliedCoupon={leg.appliedCoupon}
                totalLabel={`Store ${i + 1} Subtotal Payable`}
              />
            </div>
          ))}
          <div className="rounded-lg border border-[#1BA672]/25 bg-[#ECFDF5]/60 p-2.5">
            <SingleBillRows
              bill={bill}
              appliedCoupon={null}
              totalLabel={`Combined ${legs.length}-Store Total Payable`}
            />
          </div>
        </div>
      ) : (
        <SingleBillRows bill={bill} appliedCoupon={appliedCoupon} />
      )}
    </div>
  );
}
